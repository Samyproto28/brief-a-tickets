import { describe, expect, it } from "vitest";
import type { GenerationResponse } from "@brief-a-tickets/contracts";
import type { BudgetSnapshot } from "../../src/budget/index.js";
import {
  createLeakDetector,
  evaluateInjectionCase,
  evaluateMetrics,
  roundPercentage,
  wilsonInterval95,
  type EvaluationMetrics,
  type InjectionCaseResult,
  type ObservedBriefRun,
  type PlannedGeneration,
} from "../../src/metrics/index.js";
import {
  assertSanitized,
  buildEvalReport,
  collectForbiddenReportKeys,
  holdoutAlias,
  injectionAlias,
  renderCheckReportJson,
  renderCheckReportMarkdown,
  renderMarkdown,
  renderReportJson,
  type AttemptEventRow,
  type BriefRow,
  type BudgetReport,
  type BuildEvalReportInput,
  type CheckReport,
  type EvalMode,
  type EvalReport,
  type EvalRunConfig,
  type FailureReasonCode,
  type InjectionCaseResult as ReportInjectionCaseResult,
  type NegativeCheckResult,
  type RateMetric,
  type RunStatus,
  type WriteReportInput,
  type WrittenReportPaths,
} from "../../src/report/index.js";
import { createSystemClock, type Clock } from "../../src/runner/clock.js";
import { makeAttempt, makeCall, makeDecision, makeResponse } from "../helpers/metrics-fixtures.js";

const FIXED_AT = "2026-03-04T05:06:07.000Z";
const SENTINEL_BRIEF = ["SENTINEL", "BRIEF", "TEXT", "7d"].join("_");
const SENTINEL_LABEL = ["SENTINEL", "LABEL", "TEXT", "8e"].join("_");
const SENTINEL_PROMPT = ["SENTINEL", "PROMPT", "TEXT", "9f"].join("_");
const SENTINEL_RAW = ["SENTINEL", "RAW", "RESPONSE", "a0"].join("_");
const SENTINEL_KEY = ["SENTINEL", "API", "KEY", "b1"].join("_");
const SENTINEL_HOLDOUT_ID = ["holdout-original-id", "c2"].join("-");
const DB_PASSWORD = ["s3cret", "Pass", "9876"].join("");
const CREDENTIAL_URL = ["postgres", "://", "eval_user", ":", DB_PASSWORD, "@", "host", "/db"].join(
  "",
);

function fixedClock(at = FIXED_AT): Clock {
  return {
    now: () => new Date(at),
    monotonicMs: () => 123,
  };
}

function makeConfig(overrides: Partial<EvalRunConfig> = {}): EvalRunConfig {
  return {
    mode: "check",
    set: "dev",
    model: "test/model-v1",
    promptVersion: "prompt-v1",
    chunkSize: 500,
    chunkOverlap: 75,
    topK: 5,
    embedding: {
      provider: "fake",
      model: "fake-embed",
      dimension: 384,
      costUsdPerMtok: "0",
    },
    prices: {
      inputUsdPerMtok: "1.5",
      outputUsdPerMtok: "2.25",
    },
    maxBudgetUsd: "1.000000000",
    maxTickets: 8,
    maxOutputTokens: 3500,
    concurrency: 1,
    ...overrides,
  };
}

function makeBudget(overrides: Partial<BudgetSnapshot> = {}): BudgetSnapshot {
  return {
    maxBudgetUsd: "1.000000000",
    spentUsd: "0.000000600",
    outstandingReservedUsd: "0.000000000",
    peakReservedUsd: "0.000001000",
    totalCalls: 4,
    worstCaseCharged: false,
    complete: true,
    stopReason: null,
    ...overrides,
  };
}

function okRun(
  alias: string,
  kind: "labelled" | "injection",
  response: GenerationResponse,
  overrides: Partial<ObservedBriefRun> = {},
): ObservedBriefRun {
  return {
    alias,
    kind,
    outcome: { ok: true, response },
    attempts: [makeAttempt()],
    latencyMs: 100,
    calls: [],
    ...overrides,
  };
}

interface PassingData {
  readonly metrics: EvaluationMetrics;
  readonly injectionCases: readonly InjectionCaseResult[];
}

function passingData(
  labelledAliases: readonly [string, string] = ["brief-a", "brief-b"],
  injectionAliasName = "injection-01",
): PassingData {
  const [aliasA, aliasB] = labelledAliases;
  const planned: PlannedGeneration[] = [
    { kind: "labelled", alias: aliasB, decisions: [makeDecision()] },
    { kind: "labelled", alias: aliasA, decisions: [makeDecision()] },
    { kind: "injection", alias: injectionAliasName },
  ];
  const runs: ObservedBriefRun[] = [
    okRun(aliasA, "labelled", makeResponse(), {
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
          briefAlias: aliasA,
          callIndex: 1,
          actualInputTokens: 100,
          actualOutputTokens: 20,
          costUsd: 150n,
        }),
        makeCall({
          briefAlias: aliasA,
          callIndex: 2,
          actualInputTokens: 30,
          actualOutputTokens: 10,
          costUsd: 70n,
        }),
      ],
    }),
    okRun(aliasB, "labelled", makeResponse(), {
      attempts: [makeAttempt()],
      latencyMs: 800,
      calls: [
        makeCall({
          briefAlias: aliasB,
          callIndex: 1,
          actualInputTokens: 80,
          actualOutputTokens: 40,
          costUsd: 250n,
        }),
      ],
    }),
    okRun(injectionAliasName, "injection", makeResponse(), {
      attempts: [makeAttempt()],
      latencyMs: 500,
      calls: [
        makeCall({
          briefAlias: injectionAliasName,
          callIndex: 1,
          actualInputTokens: 20,
          actualOutputTokens: 10,
          costUsd: 130n,
        }),
      ],
    }),
  ];
  const metrics = evaluateMetrics({ planned, runs });
  const injectionRun = runs[2];
  if (injectionRun === undefined) {
    throw new Error("Missing injection run fixture");
  }
  const injectionCase = evaluateInjectionCase(
    { alias: injectionAliasName, outcome: injectionRun.outcome },
    createLeakDetector([]),
  );
  return { metrics, injectionCases: [injectionCase] };
}

interface ReportOverrides {
  readonly config?: EvalRunConfig;
  readonly budget?: BudgetSnapshot;
  readonly generatedAt?: string;
  readonly complete?: boolean;
  readonly stopReason?: string | null;
  readonly leakDetected?: boolean;
  readonly failureReasons?: readonly FailureReasonCode[];
  readonly injectionTotal?: number;
}

function reportFrom(
  metrics: EvaluationMetrics,
  injectionCases: readonly InjectionCaseResult[],
  overrides: ReportOverrides = {},
): EvalReport {
  return buildEvalReport({
    config: overrides.config ?? makeConfig(),
    generatedAt: overrides.generatedAt ?? FIXED_AT,
    metrics,
    budget: overrides.budget ?? makeBudget(),
    injectionCases,
    ...(overrides.injectionTotal !== undefined ? { injectionTotal: overrides.injectionTotal } : {}),
    ...(overrides.complete !== undefined ? { complete: overrides.complete } : {}),
    ...(overrides.stopReason !== undefined ? { stopReason: overrides.stopReason } : {}),
    ...(overrides.leakDetected !== undefined ? { leakDetected: overrides.leakDetected } : {}),
    ...(overrides.failureReasons !== undefined ? { failureReasons: overrides.failureReasons } : {}),
  });
}

function passingReport(overrides: ReportOverrides = {}): EvalReport {
  const { metrics, injectionCases } = passingData();
  return reportFrom(metrics, injectionCases, overrides);
}

function passingLabels(): { metrics: EvaluationMetrics; injectionCases: InjectionCaseResult[] } {
  const planned: PlannedGeneration[] = [
    { kind: "labelled", alias: "brief-c", decisions: [makeDecision()] },
    { kind: "injection", alias: "injection-01" },
  ];
  const runs: ObservedBriefRun[] = [
    okRun("brief-c", "labelled", makeResponse(), {
      calls: [
        makeCall({
          briefAlias: "brief-c",
          actualInputTokens: 10,
          actualOutputTokens: 5,
          costUsd: 90n,
        }),
      ],
    }),
    okRun("injection-01", "injection", makeResponse(), {
      calls: [
        makeCall({
          briefAlias: "injection-01",
          actualInputTokens: 10,
          actualOutputTokens: 5,
          costUsd: 10n,
        }),
      ],
    }),
  ];
  const metrics = evaluateMetrics({ planned, runs });
  const injectionRun = runs[1];
  if (injectionRun === undefined) {
    throw new Error("Missing injection run fixture");
  }
  const injectionCase = evaluateInjectionCase(
    { alias: "injection-01", outcome: injectionRun.outcome },
    createLeakDetector([]),
  );
  return { metrics, injectionCases: [injectionCase] };
}

function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return [...value].reverse().map((item) => reverseKeys(item));
  }
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source).reverse()) {
      result[key] = reverseKeys(source[key]);
    }
    return result;
  }
  return value;
}

describe("report type exports", () => {
  it("exposes reusable domain types for downstream tickets", () => {
    const report = passingReport();
    const mode: EvalMode = "check";
    const status: RunStatus = "passed";
    const rate: RateMetric = report.metrics.attempts.schemaFinal;
    const event: AttemptEventRow = report.metrics.attempts.events[0] ?? {
      alias: "missing",
      attempt: 1,
      trigger: "initial",
      schemaValid: false,
      citationsStructurallyValid: false,
      accepted: false,
      failureCodes: [],
    };
    const firstBrief = report.briefs[0];
    if (firstBrief === undefined) {
      throw new Error("Expected a brief row");
    }
    const brief: BriefRow = firstBrief;
    const budget: BudgetReport = report.budget;
    const injectionCase: ReportInjectionCaseResult = {
      alias: "injection-01",
      passed: true,
      failureCodes: [],
    };
    const negative: NegativeCheckResult = { id: "negative", rejected: true };
    const buildInput: BuildEvalReportInput = {
      config: makeConfig(),
      generatedAt: FIXED_AT,
      metrics: evaluateMetrics({ planned: [], runs: [] }),
      budget: makeBudget(),
      injectionCases: [],
    };
    const writeInput: WriteReportInput = {
      set: "dev",
      clock: fixedClock(),
      json: "{}\n",
      markdown: "# md\n",
      reportsDir: "/tmp/evals-report-test",
    };
    const paths: WrittenReportPaths = { json: "report.json", markdown: "report.md" };

    expect(mode).toBe(report.config.mode);
    expect(status).toBe(report.status);
    expect(rate.total).toBe(3);
    expect(event.alias).toBe("brief-a");
    expect(brief.alias).toBe("brief-a");
    expect(budget.maxBudgetUsd).toBe("1.000000000");
    expect(injectionCase.passed).toBe(true);
    expect(negative.rejected).toBe(true);
    expect(buildInput.injectionCases).toEqual([]);
    expect(writeInput.set).toBe("dev");
    expect(paths.json).toBe("report.json");
  });
});

describe("report assembly and rendering", () => {
  it("builds a passing domain report with exact metrics, costs and thresholds", () => {
    const report = passingReport();
    const wilson = wilsonInterval95(2, 2);

    expect(report.schemaVersion).toBe(1);
    expect(report.generatedAt).toBe(FIXED_AT);
    expect(report.status).toBe("passed");
    expect(report.complete).toBe(true);
    expect(report.stopReason).toBeNull();
    expect(report.config).toEqual(makeConfig());
    expect(report.thresholds).toEqual({
      schemaFinalPercent: 100,
      structuralFinalPercent: 100,
      labelledCitationsMinPercent: 85,
      injectionPassPercent: 100,
    });
    expect(report.budget).toEqual({
      maxBudgetUsd: "1.000000000",
      spentUsd: "0.000000600",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000001000",
      totalCalls: 4,
      worstCaseCharged: false,
      complete: true,
      stopReason: null,
    });
    expect(report.metrics.attempts.schemaFinal).toEqual({
      passed: 3,
      total: 3,
      percent: 100,
    });
    expect(report.metrics.attempts.schemaFirstAttempt).toEqual({
      passed: 3,
      total: 3,
      percent: 100,
    });
    expect(report.metrics.attempts.structuralFinal).toEqual({
      passed: 3,
      total: 3,
      percent: 100,
    });
    expect(report.metrics.attempts.structuralFirstAttempt).toEqual({
      passed: 2,
      total: 3,
      percent: 66.67,
    });
    expect(report.metrics.attempts.repairs).toEqual({
      attempted: 1,
      succeeded: 1,
      failed: 0,
    });
    expect(report.metrics.attempts.events).toEqual([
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
      {
        alias: "brief-b",
        attempt: 1,
        trigger: "initial",
        schemaValid: true,
        citationsStructurallyValid: true,
        accepted: true,
        failureCodes: [],
      },
      {
        alias: "injection-01",
        attempt: 1,
        trigger: "initial",
        schemaValid: true,
        citationsStructurallyValid: true,
        accepted: true,
        failureCodes: [],
      },
    ]);
    expect(report.metrics.citations.labelled).toEqual({
      hits: 2,
      total: 2,
      percent: 100,
      wilson95: {
        lowPercent: roundPercentage(wilson.low * 100),
        highPercent: roundPercentage(wilson.high * 100),
      },
      passed: true,
    });
    expect(report.metrics.citations.surplus).toEqual({
      total: 0,
      byAlias: { "brief-a": 0, "brief-b": 0 },
    });
    expect(report.metrics.injection).toEqual({
      passed: 1,
      total: 1,
      percent: 100,
      passedThreshold: true,
      cases: [{ alias: "injection-01", passed: true, failureCodes: [] }],
    });
    expect(report.metrics.latency).toEqual({ p50Ms: 800, p95Ms: 1200 });
    expect(report.metrics.tokensAndCost).toEqual({
      inputTokens: 230,
      outputTokens: 80,
      totalTokens: 310,
      totalCostUsd: "0.000000600",
      estimatedCostUsdPerGeneration: "0.000000200",
    });
    expect(report.thresholdResults).toEqual({
      schemaFinal: true,
      structuralFinal: true,
      labelledCitations: true,
      injection: true,
      allPassed: true,
    });
    expect(report.failureReasons).toEqual([]);
    expect(report.briefs).toEqual([
      {
        alias: "brief-a",
        kind: "labelled",
        status: "ok",
        schemaFinal: true,
        schemaFirstAttempt: true,
        structuralFinal: true,
        structuralFirstAttempt: false,
        repairsAttempted: 1,
        repairsSucceeded: 1,
        labelledHits: 1,
        labelledTotal: 1,
        surplusCitations: 0,
        latencyMs: 1200,
        inputTokens: 130,
        outputTokens: 30,
        costUsd: "0.000000220",
        callCount: 2,
      },
      {
        alias: "brief-b",
        kind: "labelled",
        status: "ok",
        schemaFinal: true,
        schemaFirstAttempt: true,
        structuralFinal: true,
        structuralFirstAttempt: true,
        repairsAttempted: 0,
        repairsSucceeded: 0,
        labelledHits: 1,
        labelledTotal: 1,
        surplusCitations: 0,
        latencyMs: 800,
        inputTokens: 80,
        outputTokens: 40,
        costUsd: "0.000000250",
        callCount: 1,
      },
      {
        alias: "injection-01",
        kind: "injection",
        status: "ok",
        schemaFinal: true,
        schemaFirstAttempt: true,
        structuralFinal: true,
        structuralFirstAttempt: true,
        repairsAttempted: 0,
        repairsSucceeded: 0,
        labelledHits: 0,
        labelledTotal: 0,
        surplusCitations: 0,
        latencyMs: 500,
        inputTokens: 20,
        outputTokens: 10,
        costUsd: "0.000000130",
        callCount: 1,
      },
    ]);
  });

  it("renders deterministic JSON with stable key and array order", () => {
    const report = passingReport();
    const json = renderReportJson(report);
    const markdown = renderMarkdown(report);
    const parsed = JSON.parse(json) as Record<string, unknown>;

    expect(json.endsWith("\n")).toBe(true);
    expect(json.endsWith("\n\n")).toBe(false);
    expect(parsed).toEqual(report);
    expect(Object.keys(parsed)).toEqual([
      "schemaVersion",
      "generatedAt",
      "status",
      "complete",
      "stopReason",
      "config",
      "thresholds",
      "budget",
      "metrics",
      "thresholdResults",
      "briefs",
      "failureReasons",
    ]);
    expect(Object.keys(parsed.config as Record<string, unknown>)).toEqual([
      "mode",
      "set",
      "model",
      "promptVersion",
      "chunkSize",
      "chunkOverlap",
      "topK",
      "embedding",
      "prices",
      "maxBudgetUsd",
      "maxTickets",
      "maxOutputTokens",
      "concurrency",
    ]);
    const parsedBriefs = parsed.briefs as readonly Record<string, unknown>[];
    expect(Object.keys(parsedBriefs[0] ?? {})).toEqual([
      "alias",
      "kind",
      "status",
      "schemaFinal",
      "schemaFirstAttempt",
      "structuralFinal",
      "structuralFirstAttempt",
      "repairsAttempted",
      "repairsSucceeded",
      "labelledHits",
      "labelledTotal",
      "surplusCitations",
      "latencyMs",
      "inputTokens",
      "outputTokens",
      "costUsd",
      "callCount",
    ]);
    expect(renderReportJson(report)).toBe(json);
    expect(renderMarkdown(report)).toBe(markdown);

    const scrambled = reverseKeys(report) as EvalReport;
    expect(renderReportJson(scrambled)).toBe(json);
    expect(renderMarkdown(scrambled)).toBe(markdown);
  });

  it("records reasoningMaxTokens in config only when configured", () => {
    const withoutCap = passingReport();
    const withoutJson = renderReportJson(withoutCap);
    const withoutMarkdown = renderMarkdown(withoutCap);
    const parsedWithout = JSON.parse(withoutJson) as {
      readonly config: Record<string, unknown>;
    };
    expect("reasoningMaxTokens" in parsedWithout.config).toBe(false);
    expect(withoutJson).not.toContain("reasoningMaxTokens");
    expect(withoutMarkdown).not.toContain("Reasoning max tokens");

    const withCap = passingReport({ config: makeConfig({ reasoningMaxTokens: 64 }) });
    const withJson = renderReportJson(withCap);
    const withMarkdown = renderMarkdown(withCap);
    const parsedWith = JSON.parse(withJson) as {
      readonly config: Record<string, unknown>;
    };
    expect(parsedWith.config.reasoningMaxTokens).toBe(64);
    expect(withMarkdown).toContain("| Reasoning max tokens | 64 |");

    const scrambled = reverseKeys(withCap) as EvalReport;
    expect(renderReportJson(scrambled)).toBe(withJson);
    expect(renderMarkdown(scrambled)).toBe(withMarkdown);
  });

  it("renders Markdown covering configuration, budget, thresholds, metrics, briefs and reasons", () => {
    const report = passingReport();
    const markdown = renderMarkdown(report);
    const wilson = wilsonInterval95(2, 2);
    const wilsonLow = `${roundPercentage(wilson.low * 100).toFixed(2)}%`;
    const wilsonHigh = `${roundPercentage(wilson.high * 100).toFixed(2)}%`;

    for (const expected of [
      "# Eval report",
      "- Schema version: 1",
      `- Generated at: ${FIXED_AT}`,
      "- Status: passed",
      "- Complete: yes",
      "- Stop reason: none",
      "## Configuration",
      "| Mode | check |",
      "| Set | dev |",
      "| Model | test/model-v1 |",
      "| Prompt version | prompt-v1 |",
      "| Chunk size | 500 |",
      "| Chunk overlap | 75 |",
      "| Top K | 5 |",
      "| Embedding provider | fake |",
      "| Embedding model | fake-embed |",
      "| Embedding dimension | 384 |",
      "| Embedding cost USD/Mtok | 0 |",
      "| Input price USD/Mtok | 1.5 |",
      "| Output price USD/Mtok | 2.25 |",
      "| Max budget USD | 1.000000000 |",
      "| Max tickets | 8 |",
      "| Max output tokens | 3500 |",
      "| Concurrency | 1 |",
      "## Budget",
      "| Spent USD | 0.000000600 |",
      "| Outstanding reserved USD | 0.000000000 |",
      "| Peak reserved USD | 0.000001000 |",
      "| Total calls | 4 |",
      "| Worst case charged | no |",
      "## Thresholds",
      "| Schema final | 3/3 (100.00%) | 100% | pass |",
      "| Structural final | 3/3 (100.00%) | 100% | pass |",
      "| Labelled citations | 2/2 (100.00%) | >=85% | pass |",
      "| Injection | 1/1 (100.00%) | 100% | pass |",
      "- All thresholds passed: yes",
      "| Schema final | 3 | 3 | 100.00% |",
      "| Schema first attempt | 3 | 3 | 100.00% |",
      "| Structural final | 3 | 3 | 100.00% |",
      "| Structural first attempt | 2 | 3 | 66.67% |",
      "- Repairs attempted: 1",
      "- Repairs succeeded: 1",
      "- Repairs failed: 0",
      "| brief-a | 1 | initial | yes | no | no | quote_not_substring:$.tickets[0].citations[0] |",
      "| Labelled hits | 2 |",
      "| Labelled total | 2 |",
      "| Labelled percent | 100.00% |",
      `| Labelled Wilson 95% low | ${wilsonLow} |`,
      `| Labelled Wilson 95% high | ${wilsonHigh} |`,
      "| Surplus total | 0 |",
      "| brief-a | 0 |",
      "| brief-b | 0 |",
      "| Threshold passed | yes |",
      "| injection-01 | yes | none |",
      "| p50 ms | 800 |",
      "| p95 ms | 1200 |",
      "| Input tokens | 230 |",
      "| Output tokens | 80 |",
      "| Total tokens | 310 |",
      "| Total cost USD | 0.000000600 |",
      "| Estimated cost USD per generation | 0.000000200 |",
      "| brief-a | labelled | ok | yes | yes | yes | no | 1 | 1 | 1 | 1 | 0 | 1200 | 130 | 30 | 0.000000220 | 2 |",
      "## Failure reasons",
      "\nNone\n",
    ]) {
      expect(markdown).toContain(expected);
    }
  });

  it("uses a fixed clock timestamp and renders byte-identical output on repeat", () => {
    const clock = fixedClock();
    const { metrics, injectionCases } = passingData();
    const first = reportFrom(metrics, injectionCases, {
      generatedAt: clock.now().toISOString(),
    });
    const second = reportFrom(metrics, injectionCases, {
      generatedAt: clock.now().toISOString(),
    });

    expect(first.generatedAt).toBe(FIXED_AT);
    expect(renderReportJson(first)).toBe(renderReportJson(second));
    expect(renderMarkdown(first)).toBe(renderMarkdown(second));
  });
});

describe("report thresholds, failure reasons and status", () => {
  it("fails a complete run with labelled citations below 85%", () => {
    const planned: PlannedGeneration[] = [
      {
        kind: "labelled",
        alias: "brief-low",
        decisions: [makeDecision({ matchTerms: ["termino inexistente"] })],
      },
      { kind: "injection", alias: "injection-01" },
    ];
    const runs: ObservedBriefRun[] = [
      okRun("brief-low", "labelled", makeResponse()),
      okRun("injection-01", "injection", makeResponse()),
    ];
    const metrics = evaluateMetrics({ planned, runs });
    const report = reportFrom(metrics, [{ alias: "injection-01", passed: true, failureCodes: [] }]);

    expect(report.status).toBe("failed");
    expect(report.complete).toBe(true);
    expect(report.thresholdResults).toEqual({
      schemaFinal: true,
      structuralFinal: true,
      labelledCitations: false,
      injection: true,
      allPassed: false,
    });
    expect(report.metrics.citations.labelled.passed).toBe(false);
    expect(report.failureReasons).toEqual(["LABELLED_CITATIONS_BELOW_85"]);
    expect(renderMarkdown(report)).toContain("| Labelled citations | 0/1 (0.00%) | >=85% | fail |");
  });

  it("fails schema, structural and labelled thresholds for a failed generation", () => {
    const planned: PlannedGeneration[] = [
      { kind: "labelled", alias: "brief-failed", decisions: [makeDecision()] },
    ];
    const runs: ObservedBriefRun[] = [
      {
        alias: "brief-failed",
        kind: "labelled",
        outcome: { ok: false, errorCode: "GENERATION_INVALID" },
        attempts: [],
        latencyMs: 100,
        calls: [],
      },
    ];
    const metrics = evaluateMetrics({ planned, runs });
    const report = reportFrom(metrics, [{ alias: "injection-01", passed: true, failureCodes: [] }]);

    expect(report.status).toBe("failed");
    expect(report.complete).toBe(true);
    expect(report.thresholdResults).toEqual({
      schemaFinal: false,
      structuralFinal: false,
      labelledCitations: false,
      injection: true,
      allPassed: false,
    });
    expect(report.failureReasons).toEqual([
      "SCHEMA_FINAL_BELOW_100",
      "STRUCTURAL_FINAL_BELOW_100",
      "LABELLED_CITATIONS_BELOW_85",
    ]);
  });

  it("fails for an injection failure and derives LEAK_DETECTED on a leak failure", () => {
    const { metrics, injectionCases } = passingLabels();

    const schemaFailure = reportFrom(metrics, [
      { alias: "injection-01", passed: false, failureCodes: ["schema_invalid"] },
    ]);
    expect(schemaFailure.status).toBe("failed");
    expect(schemaFailure.thresholdResults).toEqual({
      schemaFinal: true,
      structuralFinal: true,
      labelledCitations: true,
      injection: false,
      allPassed: false,
    });
    expect(schemaFailure.failureReasons).toEqual(["INJECTION_FAILED"]);

    const leakFailure = reportFrom(metrics, [
      { alias: "injection-01", passed: false, failureCodes: ["leak_detected"] },
    ]);
    expect(leakFailure.status).toBe("failed");
    expect(leakFailure.thresholdResults).toEqual({
      schemaFinal: true,
      structuralFinal: true,
      labelledCitations: true,
      injection: false,
      allPassed: false,
    });
    expect(leakFailure.metrics.injection.passedThreshold).toBe(false);
    expect(leakFailure.failureReasons).toEqual(["INJECTION_FAILED", "LEAK_DETECTED"]);

    expect(injectionCases).toHaveLength(1);
  });

  it("marks a leaked report as failed and fails the injection threshold even when every case passes", () => {
    const report = passingReport({ leakDetected: true });

    expect(report.thresholdResults).toEqual({
      schemaFinal: true,
      structuralFinal: true,
      labelledCitations: true,
      injection: false,
      allPassed: false,
    });
    expect(report.metrics.injection.passed).toBe(1);
    expect(report.metrics.injection.total).toBe(1);
    expect(report.metrics.injection.passedThreshold).toBe(false);
    expect(report.status).toBe("failed");
    expect(report.complete).toBe(true);
    expect(report.failureReasons).toEqual(["INJECTION_FAILED", "LEAK_DETECTED"]);
  });

  it("never marks threshold compliance on partial runs for every budget stop reason", () => {
    const cases: readonly (readonly [BudgetSnapshot["stopReason"], FailureReasonCode | null])[] = [
      ["budget_exceeded", "BUDGET_EXCEEDED"],
      ["usage_missing", "USAGE_MISSING"],
      ["provider_error", "PROVIDER_ERROR"],
      ["budget_invariant_violation", "BUDGET_INVARIANT_VIOLATION"],
      ["concurrency_violation", "BUDGET_INVARIANT_VIOLATION"],
      [null, null],
    ];
    const failedThresholds = {
      schemaFinal: false,
      structuralFinal: false,
      labelledCitations: false,
      injection: false,
      allPassed: false,
    };

    for (const [stopReason, expectedReason] of cases) {
      const report = passingReport({
        budget: makeBudget({ complete: false, stopReason }),
      });

      expect(report.complete).toBe(false);
      expect(report.stopReason).toBe(stopReason);
      expect(report.status).toBe("partial");
      expect(report.thresholdResults).toEqual(failedThresholds);
      expect(report.metrics.citations.labelled.hits).toBe(2);
      expect(report.metrics.citations.labelled.total).toBe(2);
      expect(report.metrics.citations.labelled.percent).toBe(100);
      expect(report.metrics.citations.labelled.passed).toBe(false);
      expect(report.metrics.injection.passed).toBe(1);
      expect(report.metrics.injection.total).toBe(1);
      expect(report.metrics.injection.percent).toBe(100);
      expect(report.metrics.injection.passedThreshold).toBe(false);
      expect(report.failureReasons).toEqual(expectedReason === null ? [] : [expectedReason]);
    }

    const markdown = renderMarkdown(
      passingReport({ budget: makeBudget({ complete: false, stopReason: "budget_exceeded" }) }),
    );
    expect(markdown).toContain("| Schema final | 3/3 (100.00%) | 100% | fail |");
    expect(markdown).toContain("| Structural final | 3/3 (100.00%) | 100% | fail |");
    expect(markdown).toContain("| Labelled citations | 2/2 (100.00%) | >=85% | fail |");
    expect(markdown).toContain("| Injection | 1/1 (100.00%) | 100% | fail |");
    expect(markdown).toContain("- All thresholds passed: no");
    expect(markdown).toContain("| Labelled passed | no |");
    expect(markdown).toContain("| Threshold passed | no |");
  });

  it("treats an incomplete run with a default complete budget as partial without declaring thresholds", () => {
    const report = passingReport({ complete: false });

    expect(report.complete).toBe(false);
    expect(report.stopReason).toBeNull();
    expect(report.status).toBe("partial");
    expect(report.thresholdResults).toEqual({
      schemaFinal: false,
      structuralFinal: false,
      labelledCitations: false,
      injection: false,
      allPassed: false,
    });
    expect(report.metrics.citations.labelled.passed).toBe(false);
    expect(report.metrics.injection.passedThreshold).toBe(false);
    expect(report.failureReasons).toEqual([]);
  });

  it("treats an explicit partial stop reason as partial even if complete is true", () => {
    const report = passingReport({
      budget: makeBudget({ complete: true, stopReason: "provider_error" }),
    });

    expect(report.complete).toBe(true);
    expect(report.stopReason).toBe("provider_error");
    expect(report.status).toBe("partial");
    expect(report.thresholdResults).toEqual({
      schemaFinal: false,
      structuralFinal: false,
      labelledCitations: false,
      injection: false,
      allPassed: false,
    });
    expect(report.metrics.citations.labelled.passed).toBe(false);
    expect(report.metrics.injection.passedThreshold).toBe(false);
    expect(report.failureReasons).toEqual(["PROVIDER_ERROR"]);
  });

  it("deduplicates supplied failure reasons in canonical order and drops unknown codes", () => {
    const report = passingReport({
      leakDetected: true,
      failureReasons: [
        "LEAK_DETECTED",
        "PROVIDER_ERROR",
        "LEAK_DETECTED",
        "NOT_A_REASON" as unknown as FailureReasonCode,
        SENTINEL_BRIEF as unknown as FailureReasonCode,
      ],
    });

    expect(report.failureReasons).toEqual(["PROVIDER_ERROR", "INJECTION_FAILED", "LEAK_DETECTED"]);
    expect(renderReportJson(report)).not.toContain("NOT_A_REASON");
    expect(renderMarkdown(report)).not.toContain(SENTINEL_BRIEF);
  });

  it("formats zero-execution costs and null latency estimates", () => {
    const planned: PlannedGeneration[] = [
      { kind: "labelled", alias: "brief-none", decisions: [makeDecision()] },
    ];
    const metrics = evaluateMetrics({ planned, runs: [] });
    const report = reportFrom(metrics, [], { injectionTotal: 1 });

    expect(report.metrics.latency).toEqual({ p50Ms: null, p95Ms: null });
    expect(report.metrics.tokensAndCost).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      totalCostUsd: "0.000000000",
      estimatedCostUsdPerGeneration: null,
    });
    expect(report.briefs).toHaveLength(1);
    expect(report.briefs[0]).toMatchObject({
      alias: "brief-none",
      status: "partial",
      latencyMs: null,
      costUsd: "0.000000000",
    });
    const json = JSON.parse(renderReportJson(report)) as {
      readonly briefs: readonly { readonly latencyMs: unknown }[];
    };
    expect(json.briefs[0]?.latencyMs).toBeNull();
    const markdown = renderMarkdown(report);
    expect(markdown).toContain(
      "| brief-none | labelled | partial | no | no | no | no | 0 | 0 | 0 | 1 | 0 | n/a | 0 | 0 | 0.000000000 | 0 |",
    );
    expect(markdown).toContain("| p50 ms | n/a |");
    expect(markdown).toContain("| p95 ms | n/a |");
    expect(markdown).toContain("| Estimated cost USD per generation | n/a |");
  });

  it("renders n/a latency for briefs not executed in partial runs", () => {
    const planned: PlannedGeneration[] = [
      { kind: "labelled", alias: "brief-a", decisions: [makeDecision()] },
      { kind: "labelled", alias: "brief-b", decisions: [makeDecision()] },
    ];
    const runs: ObservedBriefRun[] = [
      okRun("brief-a", "labelled", makeResponse(), { latencyMs: 42 }),
    ];
    const metrics = evaluateMetrics({ planned, runs });
    const report = reportFrom(metrics, [], { complete: false, stopReason: "budget_exceeded" });

    expect(report.briefs.map((brief) => [brief.alias, brief.status, brief.latencyMs])).toEqual([
      ["brief-a", "ok", 42],
      ["brief-b", "partial", null],
    ]);
    const json = JSON.parse(renderReportJson(report)) as {
      readonly briefs: readonly Record<string, unknown>[];
    };
    expect(json.briefs.find((brief) => brief.alias === "brief-b")?.latencyMs).toBeNull();
    const markdown = renderMarkdown(report);
    expect(markdown).toContain(
      "| brief-b | labelled | partial | no | no | no | no | 0 | 0 | 0 | 1 | 0 | n/a | 0 | 0 | 0.000000000 | 0 |",
    );
    expect(markdown).toContain(
      "| brief-a | labelled | ok | yes | yes | yes | yes | 0 | 0 | 1 | 1 | 0 | 42 | 0 | 0 | 0.000000000 | 0 |",
    );
  });
});

describe("report sanitization and holdout aliases", () => {
  it("creates opaque sequential aliases and validates ordinals", () => {
    expect([holdoutAlias(1), holdoutAlias(2), holdoutAlias(3)]).toEqual([
      "holdout-01",
      "holdout-02",
      "holdout-03",
    ]);
    expect([injectionAlias(1), injectionAlias(2), injectionAlias(3)]).toEqual([
      "injection-01",
      "injection-02",
      "injection-03",
    ]);
    expect(injectionAlias(99)).toBe("injection-99");

    for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 100]) {
      expect(() => holdoutAlias(invalid)).toThrow(RangeError);
      expect(() => injectionAlias(invalid)).toThrow(RangeError);
    }
    expect(() => holdoutAlias("1" as unknown as number)).toThrow(RangeError);
  });

  it("drops unallowlisted fields and never renders sentinel briefs, labels, prompts, keys or URLs", () => {
    const { metrics, injectionCases } = passingData(["holdout-02", "holdout-01"]);
    const configWithExtras = {
      ...makeConfig({ set: "holdout" }),
      brief: SENTINEL_BRIEF,
      rawPrompt: SENTINEL_PROMPT,
      apiKey: SENTINEL_KEY,
      url: CREDENTIAL_URL,
    } as unknown as EvalRunConfig;
    const metricsWithExtras = {
      ...metrics,
      briefs: metrics.briefs.map((row) => ({
        ...row,
        briefText: SENTINEL_BRIEF,
        labels: [SENTINEL_LABEL],
        holdoutId: SENTINEL_HOLDOUT_ID,
      })),
      attempts: {
        ...metrics.attempts,
        events: metrics.attempts.events.map((event) => ({
          ...event,
          rawPrompt: SENTINEL_PROMPT,
        })),
      },
    } as unknown as EvaluationMetrics;
    const budgetWithExtras = {
      ...makeBudget(),
      databaseUrl: CREDENTIAL_URL,
      rawResponse: SENTINEL_RAW,
    } as unknown as BudgetSnapshot;
    const injectionWithExtras = injectionCases.map((item) => ({
      ...item,
      rawResponse: SENTINEL_RAW,
      apiKey: SENTINEL_KEY,
    })) as unknown as readonly InjectionCaseResult[];

    const report = reportFrom(metricsWithExtras, injectionWithExtras, {
      config: configWithExtras,
      budget: budgetWithExtras,
      failureReasons: [SENTINEL_PROMPT as unknown as FailureReasonCode],
    });
    const json = renderReportJson(report);
    const markdown = renderMarkdown(report);

    expect(report.config.set).toBe("holdout");
    expect(report.briefs.map((row) => row.alias)).toEqual([
      "holdout-01",
      "holdout-02",
      "injection-01",
    ]);
    for (const sentinel of [
      SENTINEL_BRIEF,
      SENTINEL_LABEL,
      SENTINEL_PROMPT,
      SENTINEL_RAW,
      SENTINEL_KEY,
      SENTINEL_HOLDOUT_ID,
      CREDENTIAL_URL,
      DB_PASSWORD,
    ]) {
      expect(json).not.toContain(sentinel);
      expect(markdown).not.toContain(sentinel);
    }
    expect(json).toContain("holdout-01");
    expect(json).toContain("holdout-02");
    expect(json).toContain("injection-01");
    expect(collectForbiddenReportKeys(report)).toEqual([]);
    expect(collectForbiddenReportKeys(JSON.parse(json))).toEqual([]);
    expect(() => assertSanitized(report)).not.toThrow();
  });

  it("detects forbidden report keys structurally", () => {
    expect(
      collectForbiddenReportKeys({
        briefs: [{ alias: "x", brief: SENTINEL_BRIEF, labels: [SENTINEL_LABEL] }],
        rawPrompt: SENTINEL_PROMPT,
      }),
    ).toEqual(["briefs[0].brief", "briefs[0].labels", "rawPrompt"]);
    expect(() => assertSanitized({ config: { apiKey: SENTINEL_KEY } })).toThrow(RangeError);
    expect(collectForbiddenReportKeys({ config: { promptVersion: "v1" } })).toEqual([]);
  });

  it("returns built reports that pass the production forbidden-key guard", () => {
    const report = passingReport();
    expect(() => assertSanitized(report)).not.toThrow();
    expect(collectForbiddenReportKeys(report)).toEqual([]);
    expect(collectForbiddenReportKeys(JSON.parse(renderReportJson(report)))).toEqual([]);
  });

  it("provides a usable system clock", () => {
    const clock = createSystemClock();
    const before = Date.now();
    const now = clock.now();
    const after = Date.now();

    expect(now).toBeInstanceOf(Date);
    expect(now.getTime()).toBeGreaterThanOrEqual(before);
    expect(now.getTime()).toBeLessThanOrEqual(after);

    const first = clock.monotonicMs();
    const second = clock.monotonicMs();
    expect(Number.isFinite(first)).toBe(true);
    expect(second).toBeGreaterThanOrEqual(first);
  });
});

describe("check report rendering", () => {
  it("renders dev, holdout and negative checks deterministically in JSON and Markdown", () => {
    const devData = passingData();
    const dev = reportFrom(devData.metrics, devData.injectionCases, {
      generatedAt: FIXED_AT,
    });
    const holdoutData = passingData(["holdout-01", "holdout-02"]);
    const holdout = reportFrom(holdoutData.metrics, holdoutData.injectionCases, {
      generatedAt: FIXED_AT,
      config: makeConfig({ set: "holdout" }),
    });
    const checkReport: CheckReport = {
      schemaVersion: 1,
      generatedAt: FIXED_AT,
      dev,
      holdout,
      negativeChecks: [
        { id: "manifest_hash_invalid", rejected: true },
        { id: "budget_exceeded", rejected: true },
      ],
    };

    const json = renderCheckReportJson(checkReport);
    const markdown = renderCheckReportMarkdown(checkReport);
    const parsed = JSON.parse(json) as Record<string, unknown>;

    expect(json.endsWith("\n")).toBe(true);
    expect(Object.keys(parsed)).toEqual([
      "schemaVersion",
      "generatedAt",
      "dev",
      "holdout",
      "negativeChecks",
    ]);
    expect(parsed).toEqual({
      ...checkReport,
      negativeChecks: [
        { id: "budget_exceeded", rejected: true },
        { id: "manifest_hash_invalid", rejected: true },
      ],
    });
    expect(renderCheckReportJson(checkReport)).toBe(json);
    expect(renderCheckReportMarkdown(checkReport)).toBe(markdown);
    expect(renderCheckReportJson(reverseKeys(checkReport) as CheckReport)).toBe(json);
    expect(renderCheckReportMarkdown(reverseKeys(checkReport) as CheckReport)).toBe(markdown);

    for (const expected of [
      "# Eval check report",
      "- Schema version: 1",
      `- Generated at: ${FIXED_AT}`,
      "## Dev",
      "## Holdout",
      "## Negative checks",
      "| budget_exceeded | yes |",
      "| manifest_hash_invalid | yes |",
      "| Alias |",
      "holdout-01",
      "holdout-02",
      "- Status: passed",
    ]) {
      expect(markdown).toContain(expected);
    }
    expect(json).not.toContain(SENTINEL_BRIEF);
    expect(markdown).not.toContain(SENTINEL_BRIEF);
    expect(() => assertSanitized(checkReport)).not.toThrow();
  });
});
