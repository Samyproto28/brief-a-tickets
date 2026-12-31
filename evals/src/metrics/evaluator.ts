import type { GenerationAttemptObservation } from "@brief-a-tickets/api/eval";
import type { GenerationResponse } from "@brief-a-tickets/contracts";
import type { BudgetCallRecord, NanoUsd } from "../budget/index.js";
import type { ExpectedDecision } from "../datasets/index.js";
import { evaluateDecisions, verifyResponseCitations } from "./decisions.js";
import {
  percentageOf,
  percentileNearestRank,
  roundPercentage,
  wilsonInterval95,
} from "./statistics.js";
import { passes100, passesAtLeast85 } from "./thresholds.js";

export interface PlannedLabelledGeneration {
  readonly kind: "labelled";
  readonly alias: string;
  readonly decisions: readonly ExpectedDecision[];
}

export interface PlannedInjectionGeneration {
  readonly kind: "injection";
  readonly alias: string;
}

export type PlannedGeneration = PlannedLabelledGeneration | PlannedInjectionGeneration;

export type ObservedOutcome =
  | { readonly ok: true; readonly response: GenerationResponse }
  | { readonly ok: false; readonly errorCode: string };

export interface ObservedBriefRun {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly outcome: ObservedOutcome;
  readonly attempts: readonly GenerationAttemptObservation[];
  readonly latencyMs: number;
  readonly calls: readonly BudgetCallRecord[];
}

export interface EvaluationInput {
  readonly planned: readonly PlannedGeneration[];
  readonly runs?: readonly ObservedBriefRun[];
}

export interface AttemptRate {
  readonly passed: number;
  readonly total: number;
  readonly percent: number;
}

export interface RepairMetrics {
  readonly attempted: number;
  readonly succeeded: number;
  readonly failed: number;
}

export interface AttemptEventRow {
  readonly alias: string;
  readonly attempt: 1 | 2;
  readonly trigger: "initial" | "repair";
  readonly schemaValid: boolean;
  readonly citationsStructurallyValid: boolean;
  readonly accepted: boolean;
  readonly failureCodes: readonly string[];
}

export interface AttemptMetrics {
  readonly schemaFinal: AttemptRate;
  readonly schemaFirstAttempt: AttemptRate;
  readonly structuralFinal: AttemptRate;
  readonly structuralFirstAttempt: AttemptRate;
  readonly repairs: RepairMetrics;
  readonly events: readonly AttemptEventRow[];
}

export interface WilsonPercentInterval {
  readonly lowPercent: number;
  readonly highPercent: number;
}

export interface LabelledCitationMetrics {
  readonly hits: number;
  readonly total: number;
  readonly percent: number;
  readonly wilson95: WilsonPercentInterval;
  readonly passed: boolean;
}

export interface SurplusMetrics {
  readonly total: number;
  readonly byAlias: Readonly<Record<string, number>>;
}

export interface LatencyMetrics {
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
}

export interface TokenAndCostMetrics {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly totalCostUsd: NanoUsd;
  readonly callCount: number;
}

export interface BriefMetricsRow {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly status: "ok" | "failed" | "partial";
  readonly schemaFinal: boolean;
  readonly schemaFirstAttempt: boolean;
  readonly structuralFinal: boolean;
  readonly structuralFirstAttempt: boolean;
  readonly repairs: RepairMetrics;
  readonly labelledHits: number;
  readonly labelledTotal: number;
  readonly surplusCitations: number;
  readonly latencyMs: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly costUsd: NanoUsd;
  readonly callCount: number;
}

export interface EvaluatorThresholdResults {
  readonly schemaFinal: boolean;
  readonly structuralFinal: boolean;
  readonly labelledCitations: boolean;
}

export interface EvaluationMetrics {
  readonly plannedGenerations: number;
  readonly executedGenerations: number;
  readonly attempts: AttemptMetrics;
  readonly citations: {
    readonly labelled: LabelledCitationMetrics;
    readonly surplus: SurplusMetrics;
  };
  readonly latency: LatencyMetrics;
  readonly tokensAndCost: TokenAndCostMetrics;
  readonly thresholdResults: EvaluatorThresholdResults;
  readonly briefs: readonly BriefMetricsRow[];
}

export function evaluateMetrics(input: EvaluationInput): EvaluationMetrics {
  const runs = input.runs ?? [];
  const plannedByAlias = new Map<string, PlannedGeneration>();
  for (const item of input.planned) {
    if (plannedByAlias.has(item.alias)) {
      throw new RangeError("Planned aliases must be unique");
    }
    plannedByAlias.set(item.alias, item);
  }

  const runsByAlias = new Map<string, ObservedBriefRun>();
  for (const run of runs) {
    const planned = plannedByAlias.get(run.alias);
    if (planned === undefined) {
      throw new RangeError("Observed run alias is not planned");
    }
    if (planned.kind !== run.kind) {
      throw new RangeError("Observed run kind does not match planned kind");
    }
    if (runsByAlias.has(run.alias)) {
      throw new RangeError("Observed run aliases must be unique");
    }
    runsByAlias.set(run.alias, run);
  }

  const rows: BriefMetricsRow[] = [];
  const events: AttemptEventRow[] = [];
  const latencyValues: number[] = [];
  const labelledAliases: string[] = [];
  const surplusByAlias = new Map<string, number>();

  let executedGenerations = 0;
  let schemaFinalPassed = 0;
  let schemaFirstAttemptPassed = 0;
  let structuralFinalPassed = 0;
  let structuralFirstAttemptPassed = 0;
  let repairsAttempted = 0;
  let repairsSucceeded = 0;
  let repairsFailed = 0;
  let labelledHits = 0;
  let labelledTotal = 0;
  let surplusTotal = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalCostUsd: NanoUsd = 0n;
  let totalCalls = 0;

  for (const item of input.planned) {
    const run = runsByAlias.get(item.alias);
    if (run !== undefined) {
      executedGenerations += 1;
      latencyValues.push(run.latencyMs);
    }

    const orderedAttempts =
      run === undefined
        ? []
        : [...run.attempts].sort((left, right) => left.attempt - right.attempt);

    const firstAttempt = orderedAttempts.find((observation) => observation.attempt === 1);
    const syntheticRepair: AttemptEventRow | undefined =
      run !== undefined &&
      !run.outcome.ok &&
      firstAttempt !== undefined &&
      !firstAttempt.accepted &&
      !orderedAttempts.some((observation) => observation.attempt === 2)
        ? {
            alias: item.alias,
            attempt: 2,
            trigger: "repair",
            schemaValid: false,
            citationsStructurallyValid: false,
            accepted: false,
            failureCodes: [sanitizeFailureCode(run.outcome.errorCode)],
          }
        : undefined;

    for (const observation of orderedAttempts) {
      events.push({
        alias: item.alias,
        attempt: observation.attempt,
        trigger: observation.trigger,
        schemaValid: observation.schemaValid,
        citationsStructurallyValid: observation.citationsStructurallyValid,
        accepted: observation.accepted,
        failureCodes: [...observation.failureCodes],
      });
    }
    if (syntheticRepair !== undefined) {
      events.push({ ...syntheticRepair, failureCodes: [...syntheticRepair.failureCodes] });
    }

    const schemaFirstAttempt = firstAttempt?.schemaValid ?? false;
    const structuralFirstAttempt = firstAttempt?.citationsStructurallyValid ?? false;

    let repairAttempted = syntheticRepair === undefined ? 0 : 1;
    let repairSucceeded = 0;
    for (const observation of orderedAttempts) {
      if (observation.trigger !== "repair") {
        continue;
      }
      repairAttempted += 1;
      if (observation.accepted) {
        repairSucceeded += 1;
      }
    }
    const repairFailed = repairAttempted - repairSucceeded;

    const response = run !== undefined && run.outcome.ok ? run.outcome.response : null;
    const schemaFinal = response !== null;
    const structuralFinal = response !== null && verifyResponseCitations(response).ok;

    if (schemaFinal) {
      schemaFinalPassed += 1;
    }
    if (schemaFirstAttempt) {
      schemaFirstAttemptPassed += 1;
    }
    if (structuralFinal) {
      structuralFinalPassed += 1;
    }
    if (structuralFirstAttempt) {
      structuralFirstAttemptPassed += 1;
    }
    repairsAttempted += repairAttempted;
    repairsSucceeded += repairSucceeded;
    repairsFailed += repairFailed;

    let labelledHitsForRow = 0;
    let labelledTotalForRow = 0;
    let surplusForRow = 0;
    if (item.kind === "labelled") {
      labelledAliases.push(item.alias);
      const decisionResult = evaluateDecisions({ decisions: item.decisions }, response);
      labelledHitsForRow = decisionResult.hits;
      labelledTotalForRow = decisionResult.total;
      surplusForRow = decisionResult.surplus.total;
      labelledHits += labelledHitsForRow;
      labelledTotal += labelledTotalForRow;
      surplusTotal += surplusForRow;
      surplusByAlias.set(item.alias, surplusForRow);
    }

    let rowInputTokens = 0;
    let rowOutputTokens = 0;
    let rowCostUsd: NanoUsd = 0n;
    let rowCalls = 0;
    if (run !== undefined) {
      for (const call of run.calls) {
        rowCalls += 1;
        rowInputTokens += call.actualInputTokens ?? 0;
        rowOutputTokens += call.actualOutputTokens ?? 0;
        rowCostUsd += call.costUsd;
      }
    }
    inputTokens += rowInputTokens;
    outputTokens += rowOutputTokens;
    totalCostUsd += rowCostUsd;
    totalCalls += rowCalls;

    rows.push({
      alias: item.alias,
      kind: item.kind,
      status: run === undefined ? "partial" : run.outcome.ok ? "ok" : "failed",
      schemaFinal,
      schemaFirstAttempt,
      structuralFinal,
      structuralFirstAttempt,
      repairs: {
        attempted: repairAttempted,
        succeeded: repairSucceeded,
        failed: repairFailed,
      },
      labelledHits: labelledHitsForRow,
      labelledTotal: labelledTotalForRow,
      surplusCitations: surplusForRow,
      latencyMs: run === undefined ? null : run.latencyMs,
      inputTokens: rowInputTokens,
      outputTokens: rowOutputTokens,
      totalTokens: rowInputTokens + rowOutputTokens,
      costUsd: rowCostUsd,
      callCount: rowCalls,
    });
  }

  const sortedLabelledAliases = [...labelledAliases].sort(compareCodePoints);
  const surplusCounts: Record<string, number> = Object.fromEntries(
    sortedLabelledAliases.map((alias) => [alias, surplusByAlias.get(alias) ?? 0]),
  );

  const totalGenerations = input.planned.length;
  const labelledWilson = wilsonInterval95(labelledHits, labelledTotal);
  const labelledPassed = passesAtLeast85(labelledHits, labelledTotal);
  const schemaFinalThreshold = passes100(schemaFinalPassed, totalGenerations);
  const structuralFinalThreshold = passes100(structuralFinalPassed, totalGenerations);

  return {
    plannedGenerations: totalGenerations,
    executedGenerations,
    attempts: {
      schemaFinal: {
        passed: schemaFinalPassed,
        total: totalGenerations,
        percent: percentageOf(schemaFinalPassed, totalGenerations),
      },
      schemaFirstAttempt: {
        passed: schemaFirstAttemptPassed,
        total: totalGenerations,
        percent: percentageOf(schemaFirstAttemptPassed, totalGenerations),
      },
      structuralFinal: {
        passed: structuralFinalPassed,
        total: totalGenerations,
        percent: percentageOf(structuralFinalPassed, totalGenerations),
      },
      structuralFirstAttempt: {
        passed: structuralFirstAttemptPassed,
        total: totalGenerations,
        percent: percentageOf(structuralFirstAttemptPassed, totalGenerations),
      },
      repairs: {
        attempted: repairsAttempted,
        succeeded: repairsSucceeded,
        failed: repairsFailed,
      },
      events,
    },
    citations: {
      labelled: {
        hits: labelledHits,
        total: labelledTotal,
        percent: percentageOf(labelledHits, labelledTotal),
        wilson95: {
          lowPercent: roundPercentage(labelledWilson.low * 100),
          highPercent: roundPercentage(labelledWilson.high * 100),
        },
        passed: labelledPassed,
      },
      surplus: {
        total: surplusTotal,
        byAlias: surplusCounts,
      },
    },
    latency: {
      p50Ms: percentileNearestRank(latencyValues, 50),
      p95Ms: percentileNearestRank(latencyValues, 95),
    },
    tokensAndCost: {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      totalCostUsd,
      callCount: totalCalls,
    },
    thresholdResults: {
      schemaFinal: schemaFinalThreshold,
      structuralFinal: structuralFinalThreshold,
      labelledCitations: labelledPassed,
    },
    briefs: rows,
  };
}

const KNOWN_FAILURE_CODES: ReadonlySet<string> = new Set([
  "SERVICE_UNAVAILABLE",
  "PROVIDER_ERROR",
  "GENERATION_INVALID",
  "BUDGET_EXCEEDED",
  "USAGE_MISSING",
  "BUDGET_INVARIANT_VIOLATION",
  "CONCURRENCY_VIOLATION",
  "UNKNOWN_ERROR",
]);

function sanitizeFailureCode(value: string): string {
  return KNOWN_FAILURE_CODES.has(value) ? value : "UNKNOWN_ERROR";
}

function compareCodePoints(left: string, right: string): number {
  const leftCodePoints = Array.from(left, (character) => character.codePointAt(0) ?? 0);
  const rightCodePoints = Array.from(right, (character) => character.codePointAt(0) ?? 0);
  const length = Math.min(leftCodePoints.length, rightCodePoints.length);

  for (let index = 0; index < length; index += 1) {
    const leftCodePoint = leftCodePoints[index] ?? 0;
    const rightCodePoint = rightCodePoints[index] ?? 0;
    if (leftCodePoint !== rightCodePoint) {
      return leftCodePoint < rightCodePoint ? -1 : 1;
    }
  }

  if (leftCodePoints.length === rightCodePoints.length) {
    return 0;
  }
  return leftCodePoints.length < rightCodePoints.length ? -1 : 1;
}
