import { describe, expect, it } from "vitest";
import type { GenerationResponse } from "@brief-a-tickets/contracts";
import {
  evaluateMetrics,
  type AttemptEventRow,
  type AttemptMetrics,
  type AttemptRate,
  type BriefMetricsRow,
  type EvaluationInput,
  type EvaluationMetrics,
  type EvaluatorThresholdResults,
  type LabelledCitationMetrics,
  type LatencyMetrics,
  type ObservedBriefRun,
  type ObservedOutcome,
  type PlannedGeneration,
  type PlannedInjectionGeneration,
  type PlannedLabelledGeneration,
  type RepairMetrics,
  type SurplusMetrics,
  type TokenAndCostMetrics,
  type WilsonPercentInterval,
} from "../../src/metrics/index.js";
import {
  makeAttempt,
  makeCall,
  makeDecision,
  makeResponse,
  makeSource,
  makeTicket,
} from "../helpers/metrics-fixtures.js";

function labelledPlan(alias: string, decisions = [makeDecision()]): PlannedLabelledGeneration {
  return { kind: "labelled", alias, decisions };
}

function injectionPlan(alias: string): PlannedInjectionGeneration {
  return { kind: "injection", alias };
}

function okRun(
  alias: string,
  kind: "labelled" | "injection",
  response: GenerationResponse,
  overrides: Partial<ObservedBriefRun> = {},
): ObservedBriefRun {
  const outcome: ObservedOutcome = { ok: true, response };
  return {
    alias,
    kind,
    outcome,
    attempts: [makeAttempt()],
    latencyMs: 100,
    calls: [],
    ...overrides,
  };
}

function failedRun(
  alias: string,
  kind: "labelled" | "injection",
  errorCode: string,
  overrides: Partial<ObservedBriefRun> = {},
): ObservedBriefRun {
  const outcome: ObservedOutcome = { ok: false, errorCode };
  return {
    alias,
    kind,
    outcome,
    attempts: [],
    latencyMs: 100,
    calls: [],
    ...overrides,
  };
}

function serializeForScan(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) =>
    typeof nested === "bigint" ? nested.toString() : nested,
  );
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      deepFreeze(nested);
    }
    Object.freeze(value);
  }
  return value;
}

describe("evaluateMetrics attempts and repairs", () => {
  it("reports a successful repair with first-attempt and final metrics distinct", () => {
    const input: EvaluationInput = {
      planned: [labelledPlan("brief-a")],
      runs: [
        okRun("brief-a", "labelled", makeResponse(), {
          attempts: [
            makeAttempt({
              attempt: 1,
              trigger: "initial",
              schemaValid: true,
              citationsStructurallyValid: false,
              accepted: false,
              failureCodes: ["quote_not_substring:$.tickets[0].citations[0]"],
            }),
            makeAttempt({
              attempt: 2,
              trigger: "repair",
              schemaValid: true,
              citationsStructurallyValid: true,
              accepted: true,
              failureCodes: [],
            }),
          ],
          latencyMs: 1200,
          calls: [
            makeCall({
              briefAlias: "brief-a",
              callIndex: 1,
              actualInputTokens: 100,
              actualOutputTokens: 20,
              costUsd: 150n,
            }),
            makeCall({
              briefAlias: "brief-a",
              callIndex: 2,
              actualInputTokens: 30,
              actualOutputTokens: 10,
              costUsd: 70n,
            }),
          ],
        }),
      ],
    };

    const result: EvaluationMetrics = evaluateMetrics(input);
    const attempts: AttemptMetrics = result.attempts;
    const schemaFinal: AttemptRate = { passed: 1, total: 1, percent: 100 };
    const repairs: RepairMetrics = { attempted: 1, succeeded: 1, failed: 0 };
    const wilson95: WilsonPercentInterval = { lowPercent: 20.65, highPercent: 100 };
    const labelled: LabelledCitationMetrics = {
      hits: 1,
      total: 1,
      percent: 100,
      wilson95,
      passed: true,
    };
    const surplus: SurplusMetrics = {
      total: 0,
      byAlias: { "brief-a": 0 },
    };
    const latency: LatencyMetrics = { p50Ms: 1200, p95Ms: 1200 };
    const tokensAndCost: TokenAndCostMetrics = {
      inputTokens: 130,
      outputTokens: 30,
      totalTokens: 160,
      totalCostUsd: 220n,
      callCount: 2,
    };
    const thresholdResults: EvaluatorThresholdResults = {
      schemaFinal: true,
      structuralFinal: true,
      labelledCitations: true,
    };

    expect(result.plannedGenerations).toBe(1);
    expect(result.executedGenerations).toBe(1);
    expect(attempts.schemaFinal).toEqual(schemaFinal);
    expect(attempts.schemaFirstAttempt).toEqual(schemaFinal);
    expect(attempts.structuralFinal).toEqual(schemaFinal);
    expect(attempts.structuralFirstAttempt).toEqual({
      passed: 0,
      total: 1,
      percent: 0,
    });
    expect(attempts.repairs).toEqual(repairs);
    expect(attempts.events).toEqual<AttemptEventRow[]>([
      {
        alias: "brief-a",
        attempt: 1,
        trigger: "initial",
        schemaValid: true,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["quote_not_substring:$.tickets[0].citations[0]"],
      },
      {
        alias: "brief-a",
        attempt: 2,
        trigger: "repair",
        schemaValid: true,
        citationsStructurallyValid: true,
        accepted: true,
        failureCodes: [],
      },
    ]);
    expect(result.citations.labelled).toEqual(labelled);
    expect(result.citations.surplus).toEqual(surplus);
    expect(result.latency).toEqual(latency);
    expect(result.tokensAndCost).toEqual(tokensAndCost);
    expect(result.thresholdResults).toEqual(thresholdResults);
    expect(result.briefs).toEqual<BriefMetricsRow[]>([
      {
        alias: "brief-a",
        kind: "labelled",
        status: "ok",
        schemaFinal: true,
        schemaFirstAttempt: true,
        structuralFinal: true,
        structuralFirstAttempt: false,
        repairs,
        labelledHits: 1,
        labelledTotal: 1,
        surplusCitations: 0,
        latencyMs: 1200,
        inputTokens: 130,
        outputTokens: 30,
        totalTokens: 160,
        costUsd: 220n,
        callCount: 2,
      },
    ]);
  });

  it("counts a failed repair and fails every decision of the Brief", () => {
    const decisions = [makeDecision(), makeDecision({ id: "d2", matchTerms: ["otro termino"] })];
    const result = evaluateMetrics({
      planned: [labelledPlan("brief-b", decisions)],
      runs: [
        failedRun("brief-b", "labelled", "GENERATION_INVALID", {
          attempts: [
            makeAttempt({
              schemaValid: false,
              citationsStructurallyValid: false,
              accepted: false,
              failureCodes: ["invalid_json"],
            }),
            makeAttempt({
              attempt: 2,
              trigger: "repair",
              schemaValid: false,
              citationsStructurallyValid: false,
              accepted: false,
              failureCodes: ["invalid_json"],
            }),
          ],
          latencyMs: 900,
          calls: [
            makeCall({
              briefAlias: "brief-b",
              callIndex: 1,
              actualInputTokens: 10,
              actualOutputTokens: 0,
              costUsd: 100n,
            }),
            makeCall({
              briefAlias: "brief-b",
              callIndex: 2,
              actualInputTokens: null,
              actualOutputTokens: null,
              costUsd: 300n,
              usageComplete: false,
              worstCaseCharged: true,
            }),
          ],
        }),
      ],
    });

    expect(result.attempts.schemaFinal).toEqual({ passed: 0, total: 1, percent: 0 });
    expect(result.attempts.schemaFirstAttempt).toEqual({ passed: 0, total: 1, percent: 0 });
    expect(result.attempts.structuralFinal).toEqual({ passed: 0, total: 1, percent: 0 });
    expect(result.attempts.structuralFirstAttempt).toEqual({
      passed: 0,
      total: 1,
      percent: 0,
    });
    expect(result.attempts.repairs).toEqual({ attempted: 1, succeeded: 0, failed: 1 });
    expect(result.attempts.events).toEqual<AttemptEventRow[]>([
      {
        alias: "brief-b",
        attempt: 1,
        trigger: "initial",
        schemaValid: false,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["invalid_json"],
      },
      {
        alias: "brief-b",
        attempt: 2,
        trigger: "repair",
        schemaValid: false,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["invalid_json"],
      },
    ]);
    expect(result.citations.labelled).toEqual({
      hits: 0,
      total: 2,
      percent: 0,
      wilson95: { lowPercent: 0, highPercent: 65.76 },
      passed: false,
    });
    expect(result.citations.surplus).toEqual({
      total: 0,
      byAlias: { "brief-b": 0 },
    });
    expect(result.latency).toEqual({ p50Ms: 900, p95Ms: 900 });
    expect(result.tokensAndCost).toEqual({
      inputTokens: 10,
      outputTokens: 0,
      totalTokens: 10,
      totalCostUsd: 400n,
      callCount: 2,
    });
    expect(result.thresholdResults).toEqual({
      schemaFinal: false,
      structuralFinal: false,
      labelledCitations: false,
    });
    expect(result.briefs[0]).toEqual({
      alias: "brief-b",
      kind: "labelled",
      status: "failed",
      schemaFinal: false,
      schemaFirstAttempt: false,
      structuralFinal: false,
      structuralFirstAttempt: false,
      repairs: { attempted: 1, succeeded: 0, failed: 1 },
      labelledHits: 0,
      labelledTotal: 2,
      surplusCitations: 0,
      latencyMs: 900,
      inputTokens: 10,
      outputTokens: 0,
      totalTokens: 10,
      costUsd: 400n,
      callCount: 2,
    });
  });

  it("synthesizes one failed repair event when the repair is blocked before a candidate", () => {
    const decisions = [makeDecision()];
    const result = evaluateMetrics({
      planned: [labelledPlan("brief-blocked", decisions)],
      runs: [
        failedRun("brief-blocked", "labelled", "BUDGET_EXCEEDED", {
          attempts: [
            makeAttempt({
              schemaValid: false,
              citationsStructurallyValid: false,
              accepted: false,
              failureCodes: ["invalid_json"],
            }),
          ],
          latencyMs: 100,
          calls: [
            makeCall({
              briefAlias: "brief-blocked",
              actualInputTokens: 10,
              actualOutputTokens: 5,
              costUsd: 25n,
            }),
          ],
        }),
      ],
    });

    expect(result.attempts.repairs).toEqual({ attempted: 1, succeeded: 0, failed: 1 });
    expect(result.attempts.events).toEqual<AttemptEventRow[]>([
      {
        alias: "brief-blocked",
        attempt: 1,
        trigger: "initial",
        schemaValid: false,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["invalid_json"],
      },
      {
        alias: "brief-blocked",
        attempt: 2,
        trigger: "repair",
        schemaValid: false,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["BUDGET_EXCEEDED"],
      },
    ]);
    expect(result.attempts.schemaFinal).toEqual({ passed: 0, total: 1, percent: 0 });
    expect(result.attempts.schemaFirstAttempt).toEqual({ passed: 0, total: 1, percent: 0 });
    expect(result.attempts.structuralFinal).toEqual({ passed: 0, total: 1, percent: 0 });
    expect(result.briefs[0]?.repairs).toEqual({ attempted: 1, succeeded: 0, failed: 1 });
  });

  it("sanitizes synthesized repair failure codes and covers provider and usage failures", () => {
    const sentinel = ["sentinel", "raw", "failure"].join(" ");
    const cases: readonly (readonly [string, string])[] = [
      ["PROVIDER_ERROR", "PROVIDER_ERROR"],
      ["USAGE_MISSING", "USAGE_MISSING"],
      ["SERVICE_UNAVAILABLE", "SERVICE_UNAVAILABLE"],
      [sentinel, "UNKNOWN_ERROR"],
    ];
    for (const [errorCode, expectedCode] of cases) {
      const result = evaluateMetrics({
        planned: [injectionPlan("injection-01")],
        runs: [
          failedRun("injection-01", "injection", errorCode, {
            attempts: [
              makeAttempt({
                schemaValid: false,
                citationsStructurallyValid: false,
                accepted: false,
                failureCodes: ["invalid_json"],
              }),
            ],
          }),
        ],
      });
      expect(result.attempts.repairs).toEqual({ attempted: 1, succeeded: 0, failed: 1 });
      expect(result.attempts.events[1]?.failureCodes).toEqual([expectedCode]);
      expect(serializeForScan(result)).not.toContain(sentinel);
    }
  });

  it("does not invent a repair without an initial candidate or when attempt 2 exists", () => {
    const noCandidate = evaluateMetrics({
      planned: [labelledPlan("brief-no-candidate")],
      runs: [failedRun("brief-no-candidate", "labelled", "PROVIDER_ERROR", { attempts: [] })],
    });
    expect(noCandidate.attempts.repairs).toEqual({ attempted: 0, succeeded: 0, failed: 0 });
    expect(noCandidate.attempts.events).toEqual([]);

    const realRepair = evaluateMetrics({
      planned: [labelledPlan("brief-real-repair")],
      runs: [
        failedRun("brief-real-repair", "labelled", "GENERATION_INVALID", {
          attempts: [
            makeAttempt({
              schemaValid: false,
              citationsStructurallyValid: false,
              accepted: false,
              failureCodes: ["invalid_json"],
            }),
            makeAttempt({
              attempt: 2,
              trigger: "repair",
              schemaValid: false,
              citationsStructurallyValid: false,
              accepted: false,
              failureCodes: ["invalid_json"],
            }),
          ],
        }),
      ],
    });
    expect(realRepair.attempts.repairs).toEqual({ attempted: 1, succeeded: 0, failed: 1 });
    expect(realRepair.attempts.events).toHaveLength(2);
  });

  it("recalculates structuralFinal with verifyCitations independent of the observer", () => {
    const invalidResponse = makeResponse({
      tickets: [
        makeTicket({
          citations: [{ chunkId: "chunk-1", quote: "no existe en el contenido" }],
        }),
      ],
    });
    const result = evaluateMetrics({
      planned: [labelledPlan("brief-invalid")],
      runs: [
        okRun("brief-invalid", "labelled", invalidResponse, {
          attempts: [makeAttempt()],
          latencyMs: 500,
          calls: [makeCall({ briefAlias: "brief-invalid", costUsd: 25n })],
        }),
      ],
    });

    expect(result.attempts.schemaFinal).toEqual({ passed: 1, total: 1, percent: 100 });
    expect(result.attempts.schemaFirstAttempt).toEqual({ passed: 1, total: 1, percent: 100 });
    expect(result.attempts.structuralFinal).toEqual({ passed: 0, total: 1, percent: 0 });
    expect(result.attempts.structuralFirstAttempt).toEqual({
      passed: 1,
      total: 1,
      percent: 100,
    });
    expect(result.citations.labelled.hits).toBe(0);
    expect(result.citations.labelled.total).toBe(1);
    expect(result.citations.surplus.total).toBe(0);
    expect(result.thresholdResults).toEqual({
      schemaFinal: true,
      structuralFinal: false,
      labelledCitations: false,
    });
    expect(result.briefs[0]).toMatchObject({
      alias: "brief-invalid",
      status: "ok",
      schemaFinal: true,
      schemaFirstAttempt: true,
      structuralFinal: false,
      structuralFirstAttempt: true,
      labelledHits: 0,
      labelledTotal: 1,
    });
  });
});

describe("evaluateMetrics denominators and partial runs", () => {
  it("keeps planned denominators and rows in planned order for a partial run", () => {
    const planB = labelledPlan("b-labelled", [makeDecision()]);
    const planA = labelledPlan("a-labelled", [
      makeDecision(),
      makeDecision({ id: "d2", matchTerms: ["termino dos"] }),
    ]);
    const planC = labelledPlan("c-labelled", [makeDecision()]);
    const planInjection = injectionPlan("injection-01");

    const runB = okRun("b-labelled", "labelled", makeResponse(), {
      latencyMs: 250,
      calls: [
        makeCall({
          briefAlias: "b-labelled",
          actualInputTokens: 20,
          actualOutputTokens: 5,
          costUsd: 40n,
        }),
      ],
    });
    const runA = failedRun("a-labelled", "labelled", "BUDGET_EXCEEDED", {
      attempts: [
        makeAttempt({
          schemaValid: false,
          citationsStructurallyValid: false,
          accepted: false,
          failureCodes: ["budget_exceeded"],
        }),
      ],
      latencyMs: 300,
      calls: [
        makeCall({
          briefAlias: "a-labelled",
          actualInputTokens: null,
          actualOutputTokens: null,
          costUsd: 500n,
          usageComplete: false,
          worstCaseCharged: true,
        }),
      ],
    });

    const result = evaluateMetrics({
      planned: [planB, planA, planC, planInjection],
      runs: [runA, runB],
    });

    expect(result.plannedGenerations).toBe(4);
    expect(result.executedGenerations).toBe(2);
    expect(result.attempts.schemaFinal).toEqual({ passed: 1, total: 4, percent: 25 });
    expect(result.attempts.schemaFirstAttempt).toEqual({ passed: 1, total: 4, percent: 25 });
    expect(result.attempts.structuralFinal).toEqual({ passed: 1, total: 4, percent: 25 });
    expect(result.attempts.structuralFirstAttempt).toEqual({
      passed: 1,
      total: 4,
      percent: 25,
    });
    expect(result.attempts.repairs).toEqual({ attempted: 1, succeeded: 0, failed: 1 });
    expect(result.attempts.events.map((event) => [event.alias, event.attempt])).toEqual([
      ["b-labelled", 1],
      ["a-labelled", 1],
      ["a-labelled", 2],
    ]);
    expect(result.attempts.events[1]?.failureCodes).toEqual(["budget_exceeded"]);
    expect(result.attempts.events[2]).toMatchObject({
      alias: "a-labelled",
      attempt: 2,
      trigger: "repair",
      schemaValid: false,
      citationsStructurallyValid: false,
      accepted: false,
      failureCodes: ["BUDGET_EXCEEDED"],
    });
    expect(result.citations.labelled).toEqual({
      hits: 1,
      total: 4,
      percent: 25,
      wilson95: { lowPercent: 4.56, highPercent: 69.94 },
      passed: false,
    });
    expect(result.citations.surplus).toEqual({
      total: 0,
      byAlias: { "a-labelled": 0, "b-labelled": 0, "c-labelled": 0 },
    });
    expect(Object.keys(result.citations.surplus.byAlias)).toEqual([
      "a-labelled",
      "b-labelled",
      "c-labelled",
    ]);
    expect(result.latency).toEqual({ p50Ms: 250, p95Ms: 300 });
    expect(result.tokensAndCost).toEqual({
      inputTokens: 20,
      outputTokens: 5,
      totalTokens: 25,
      totalCostUsd: 540n,
      callCount: 2,
    });
    expect(result.thresholdResults).toEqual({
      schemaFinal: false,
      structuralFinal: false,
      labelledCitations: false,
    });
    expect(result.briefs.map((row) => [row.alias, row.status, row.latencyMs])).toEqual([
      ["b-labelled", "ok", 250],
      ["a-labelled", "failed", 300],
      ["c-labelled", "partial", null],
      ["injection-01", "partial", null],
    ]);
    expect(result.briefs[2]).toMatchObject({
      alias: "c-labelled",
      kind: "labelled",
      labelledHits: 0,
      labelledTotal: 1,
      surplusCitations: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0n,
      callCount: 0,
    });
    expect(result.briefs[3]).toMatchObject({
      alias: "injection-01",
      kind: "injection",
      status: "partial",
      labelledHits: 0,
      labelledTotal: 0,
      latencyMs: null,
      callCount: 0,
    });
    expect(result.briefs[1]).toMatchObject({
      alias: "a-labelled",
      labelledHits: 0,
      labelledTotal: 2,
      costUsd: 500n,
      callCount: 1,
    });
  });

  it("returns null latencies and zero totals when nothing executed", () => {
    const planned: readonly PlannedGeneration[] = [
      labelledPlan("only", [makeDecision(), makeDecision({ id: "d2" })]),
      injectionPlan("inj"),
    ];
    const result = evaluateMetrics({ planned });

    expect(result.plannedGenerations).toBe(2);
    expect(result.executedGenerations).toBe(0);
    expect(result.attempts.schemaFinal).toEqual({ passed: 0, total: 2, percent: 0 });
    expect(result.attempts.schemaFirstAttempt).toEqual({ passed: 0, total: 2, percent: 0 });
    expect(result.attempts.structuralFinal).toEqual({ passed: 0, total: 2, percent: 0 });
    expect(result.attempts.structuralFirstAttempt).toEqual({
      passed: 0,
      total: 2,
      percent: 0,
    });
    expect(result.attempts.repairs).toEqual({ attempted: 0, succeeded: 0, failed: 0 });
    expect(result.attempts.events).toEqual([]);
    expect(result.citations.labelled).toEqual({
      hits: 0,
      total: 2,
      percent: 0,
      wilson95: { lowPercent: 0, highPercent: 65.76 },
      passed: false,
    });
    expect(result.citations.surplus).toEqual({ total: 0, byAlias: { only: 0 } });
    expect(result.latency).toEqual({ p50Ms: null, p95Ms: null });
    expect(result.tokensAndCost).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      totalCostUsd: 0n,
      callCount: 0,
    });
    expect(result.thresholdResults).toEqual({
      schemaFinal: false,
      structuralFinal: false,
      labelledCitations: false,
    });
    expect(result.briefs.map((row) => row.status)).toEqual(["partial", "partial"]);
    expect(result.briefs.every((row) => row.latencyMs === null)).toBe(true);
  });
});

describe("evaluateMetrics aggregation", () => {
  it("aggregates repairs, surplus, latency and budget records including worst case", () => {
    const responseA = makeResponse({
      tickets: [
        makeTicket({
          citations: [
            { chunkId: "chunk-1", quote: "se redondea con half-up a dos decimales" },
            { chunkId: "chunk-extra", quote: "texto extra de sobra valido" },
          ],
        }),
      ],
      sources: [
        makeSource(),
        makeSource({
          chunkId: "chunk-extra",
          source: "corpus/extra.md",
          heading: "Extras > Ruido",
          content: "texto extra de sobra valido para cita",
        }),
      ],
    });
    const runA = okRun("brief-a", "labelled", responseA, {
      attempts: [
        makeAttempt({
          attempt: 1,
          citationsStructurallyValid: false,
          accepted: false,
          failureCodes: ["quote_not_substring:$.tickets[0].citations[1]"],
        }),
        makeAttempt({
          attempt: 2,
          trigger: "repair",
          accepted: true,
        }),
      ],
      latencyMs: 1000,
      calls: [
        makeCall({
          briefAlias: "brief-a",
          callIndex: 1,
          actualInputTokens: 100,
          actualOutputTokens: 40,
          costUsd: 111n,
        }),
        makeCall({
          briefAlias: "brief-a",
          callIndex: 2,
          actualInputTokens: null,
          actualOutputTokens: null,
          costUsd: 500n,
          usageComplete: false,
          worstCaseCharged: true,
        }),
      ],
    });
    const runB = okRun("brief-b", "labelled", makeResponse(), {
      latencyMs: 2000,
      calls: [
        makeCall({
          briefAlias: "brief-b",
          actualInputTokens: 50,
          actualOutputTokens: 10,
          costUsd: 77n,
        }),
      ],
    });

    const result = evaluateMetrics({
      planned: [labelledPlan("brief-a"), labelledPlan("brief-b")],
      runs: [runB, runA],
    });

    expect(result.attempts.schemaFinal).toEqual({ passed: 2, total: 2, percent: 100 });
    expect(result.attempts.schemaFirstAttempt).toEqual({ passed: 2, total: 2, percent: 100 });
    expect(result.attempts.structuralFinal).toEqual({ passed: 2, total: 2, percent: 100 });
    expect(result.attempts.structuralFirstAttempt).toEqual({
      passed: 1,
      total: 2,
      percent: 50,
    });
    expect(result.attempts.repairs).toEqual({ attempted: 1, succeeded: 1, failed: 0 });
    expect(result.attempts.events.map((event) => [event.alias, event.attempt])).toEqual([
      ["brief-a", 1],
      ["brief-a", 2],
      ["brief-b", 1],
    ]);
    expect(result.citations.labelled).toEqual({
      hits: 2,
      total: 2,
      percent: 100,
      wilson95: { lowPercent: 34.24, highPercent: 100 },
      passed: true,
    });
    expect(result.citations.surplus).toEqual({
      total: 1,
      byAlias: { "brief-a": 1, "brief-b": 0 },
    });
    expect(result.latency).toEqual({ p50Ms: 1000, p95Ms: 2000 });
    expect(result.tokensAndCost).toEqual({
      inputTokens: 150,
      outputTokens: 50,
      totalTokens: 200,
      totalCostUsd: 688n,
      callCount: 3,
    });
    expect(result.thresholdResults).toEqual({
      schemaFinal: true,
      structuralFinal: true,
      labelledCitations: true,
    });
    expect(result.briefs.map((row) => row.alias)).toEqual(["brief-a", "brief-b"]);
    expect(result.briefs[0]).toMatchObject({
      alias: "brief-a",
      repairs: { attempted: 1, succeeded: 1, failed: 0 },
      labelledHits: 1,
      labelledTotal: 1,
      surplusCitations: 1,
      inputTokens: 100,
      outputTokens: 40,
      totalTokens: 140,
      costUsd: 611n,
      callCount: 2,
    });
    expect(result.briefs[1]).toMatchObject({
      alias: "brief-b",
      repairs: { attempted: 0, succeeded: 0, failed: 0 },
      labelledHits: 1,
      labelledTotal: 1,
      surplusCitations: 0,
      inputTokens: 50,
      outputTokens: 10,
      totalTokens: 60,
      costUsd: 77n,
      callCount: 1,
    });
  });

  it("checks the labelled citation threshold at the exact 85 percent boundary", () => {
    const response = makeResponse();
    for (const [hitCount, expectedPassed, expectedPercent] of [
      [17, true, 85],
      [16, false, 80],
    ] as const) {
      const decisions = Array.from({ length: 20 }, (_, index) =>
        makeDecision({
          id: `d-${index}`,
          matchTerms: ["redondeo half-up"],
          acceptableSources: [
            hitCount > index
              ? { source: "corpus/reglas.md", heading: "Reglas > Redondeo" }
              : { source: "corpus/reglas.md", heading: "Reglas > Otra" },
          ],
        }),
      );

      const result = evaluateMetrics({
        planned: [labelledPlan("brief-a", decisions)],
        runs: [okRun("brief-a", "labelled", response)],
      });

      expect(result.citations.labelled.hits).toBe(hitCount);
      expect(result.citations.labelled.total).toBe(20);
      expect(result.citations.labelled.percent).toBe(expectedPercent);
      expect(result.citations.labelled.passed).toBe(expectedPassed);
      expect(result.thresholdResults).toEqual({
        schemaFinal: true,
        structuralFinal: true,
        labelledCitations: expectedPassed,
      });
    }
  });

  it("is deterministic, ordered and leaves deep-frozen inputs untouched", () => {
    const planZ = labelledPlan("z-brief");
    const planA = labelledPlan("a-brief", [makeDecision({ id: "d2" })]);
    const attemptZ1 = makeAttempt({
      schemaValid: false,
      accepted: false,
      failureCodes: ["schema_invalid"],
    });
    const attemptZ2 = makeAttempt({
      attempt: 2,
      trigger: "repair",
      accepted: true,
    });
    const runZ = okRun("z-brief", "labelled", makeResponse(), {
      attempts: [attemptZ1, attemptZ2],
      latencyMs: 500,
      calls: [
        makeCall({ briefAlias: "z-brief", callIndex: 1, costUsd: 10n }),
        makeCall({ briefAlias: "z-brief", callIndex: 2, costUsd: 20n }),
      ],
    });
    const runA = okRun("a-brief", "labelled", makeResponse(), {
      latencyMs: 100,
      calls: [makeCall({ briefAlias: "a-brief", costUsd: 5n })],
    });

    const input = deepFreeze<EvaluationInput>({
      planned: [planZ, planA],
      runs: [runZ, runA],
    });

    const first = evaluateMetrics(input);
    const second = evaluateMetrics(input);
    const reversed = evaluateMetrics({
      planned: [planZ, planA],
      runs: [runA, runZ],
    });

    expect(second).toEqual(first);
    expect(reversed).toEqual(first);
    expect(input.runs?.map((run) => run.alias)).toEqual(["z-brief", "a-brief"]);
    expect(input.planned.map((item) => item.alias)).toEqual(["z-brief", "a-brief"]);
    expect(attemptZ1.failureCodes).toEqual(["schema_invalid"]);
    expect(first.attempts.events.map((event) => [event.alias, event.attempt])).toEqual([
      ["z-brief", 1],
      ["z-brief", 2],
      ["a-brief", 1],
    ]);
    expect(first.attempts.events[0]?.failureCodes).toEqual(["schema_invalid"]);
    expect(first.attempts.events[0]?.failureCodes).not.toBe(attemptZ1.failureCodes);
    expect(first.briefs.map((row) => row.alias)).toEqual(["z-brief", "a-brief"]);
    expect(Object.keys(first.citations.surplus.byAlias)).toEqual(["a-brief", "z-brief"]);
    expect(first.latency).toEqual({ p50Ms: 100, p95Ms: 500 });
  });

  it("rejects duplicate planned aliases and unknown or duplicate observed runs", () => {
    expect(() =>
      evaluateMetrics({
        planned: [labelledPlan("dup"), labelledPlan("dup")],
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMetrics({
        planned: [labelledPlan("brief-a")],
        runs: [okRun("unknown", "labelled", makeResponse())],
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMetrics({
        planned: [labelledPlan("brief-a")],
        runs: [
          okRun("brief-a", "labelled", makeResponse()),
          okRun("brief-a", "labelled", makeResponse()),
        ],
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMetrics({
        planned: [labelledPlan("brief-a")],
        runs: [okRun("brief-a", "injection", makeResponse())],
      }),
    ).toThrow(RangeError);
  });
});
