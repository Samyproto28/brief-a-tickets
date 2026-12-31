import { THRESHOLDS } from "../metrics/thresholds.js";
import type {
  AttemptEventRow,
  BriefRow,
  BudgetReport,
  CheckReport,
  EvalReport,
  EvalRunConfig,
  FailureReasonCode,
  NegativeCheckResult,
  RateMetric,
} from "./types.js";

const FAILURE_REASON_ORDER: readonly FailureReasonCode[] = [
  "BUDGET_EXCEEDED",
  "USAGE_MISSING",
  "PROVIDER_ERROR",
  "BUDGET_INVARIANT_VIOLATION",
  "SCHEMA_FINAL_BELOW_100",
  "STRUCTURAL_FINAL_BELOW_100",
  "LABELLED_CITATIONS_BELOW_85",
  "INJECTION_FAILED",
  "LEAK_DETECTED",
];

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

export function sortFailureReasons(
  reasons: readonly FailureReasonCode[],
): readonly FailureReasonCode[] {
  const present = new Set<FailureReasonCode>();
  for (const reason of reasons) {
    if (FAILURE_REASON_ORDER.includes(reason)) {
      present.add(reason);
    }
  }
  return FAILURE_REASON_ORDER.filter((reason) => present.has(reason));
}

function normalizeConfig(config: EvalRunConfig): EvalRunConfig {
  return {
    mode: config.mode,
    set: config.set,
    model: config.model,
    promptVersion: config.promptVersion,
    chunkSize: config.chunkSize,
    chunkOverlap: config.chunkOverlap,
    topK: config.topK,
    embedding: {
      provider: config.embedding.provider,
      model: config.embedding.model,
      dimension: config.embedding.dimension,
      costUsdPerMtok: config.embedding.costUsdPerMtok,
    },
    prices: {
      inputUsdPerMtok: config.prices.inputUsdPerMtok,
      outputUsdPerMtok: config.prices.outputUsdPerMtok,
    },
    maxBudgetUsd: config.maxBudgetUsd,
    maxTickets: config.maxTickets,
    maxOutputTokens: config.maxOutputTokens,
    concurrency: config.concurrency,
  };
}

function normalizeBudget(budget: BudgetReport): BudgetReport {
  return {
    maxBudgetUsd: budget.maxBudgetUsd,
    spentUsd: budget.spentUsd,
    outstandingReservedUsd: budget.outstandingReservedUsd,
    peakReservedUsd: budget.peakReservedUsd,
    totalCalls: budget.totalCalls,
    worstCaseCharged: budget.worstCaseCharged,
    complete: budget.complete,
    stopReason: budget.stopReason,
  };
}

function normalizeRate(rate: RateMetric): RateMetric {
  return {
    passed: rate.passed,
    total: rate.total,
    percent: rate.percent,
  };
}

function normalizeEvent(event: AttemptEventRow): AttemptEventRow {
  return {
    alias: event.alias,
    attempt: event.attempt,
    trigger: event.trigger,
    schemaValid: event.schemaValid,
    citationsStructurallyValid: event.citationsStructurallyValid,
    accepted: event.accepted,
    failureCodes: [...event.failureCodes],
  };
}

function sortEvents(events: readonly AttemptEventRow[]): readonly AttemptEventRow[] {
  return [...events].sort(
    (left, right) =>
      compareCodePoints(left.alias, right.alias) ||
      left.attempt - right.attempt ||
      compareCodePoints(left.trigger, right.trigger),
  );
}

function normalizeBrief(brief: BriefRow): BriefRow {
  return {
    alias: brief.alias,
    kind: brief.kind,
    status: brief.status,
    schemaFinal: brief.schemaFinal,
    schemaFirstAttempt: brief.schemaFirstAttempt,
    structuralFinal: brief.structuralFinal,
    structuralFirstAttempt: brief.structuralFirstAttempt,
    repairsAttempted: brief.repairsAttempted,
    repairsSucceeded: brief.repairsSucceeded,
    labelledHits: brief.labelledHits,
    labelledTotal: brief.labelledTotal,
    surplusCitations: brief.surplusCitations,
    latencyMs: brief.latencyMs,
    inputTokens: brief.inputTokens,
    outputTokens: brief.outputTokens,
    costUsd: brief.costUsd,
    callCount: brief.callCount,
  };
}

function sortBriefs(briefs: readonly BriefRow[]): readonly BriefRow[] {
  return [...briefs]
    .sort((left, right) => compareCodePoints(left.alias, right.alias))
    .map(normalizeBrief);
}

function normalizeRecord(
  record: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> {
  const entries = Object.entries(record).sort(([left], [right]) => compareCodePoints(left, right));
  return Object.fromEntries(entries);
}

export function normalizeEvalReport(report: EvalReport): EvalReport {
  return {
    schemaVersion: 1,
    generatedAt: report.generatedAt,
    status: report.status,
    complete: report.complete,
    stopReason: report.stopReason,
    config: normalizeConfig(report.config),
    thresholds: {
      schemaFinalPercent: THRESHOLDS.schemaFinalPercent,
      structuralFinalPercent: THRESHOLDS.structuralFinalPercent,
      labelledCitationsMinPercent: THRESHOLDS.labelledCitationsMinPercent,
      injectionPassPercent: THRESHOLDS.injectionPassPercent,
    },
    budget: normalizeBudget(report.budget),
    metrics: {
      attempts: {
        schemaFinal: normalizeRate(report.metrics.attempts.schemaFinal),
        schemaFirstAttempt: normalizeRate(report.metrics.attempts.schemaFirstAttempt),
        structuralFinal: normalizeRate(report.metrics.attempts.structuralFinal),
        structuralFirstAttempt: normalizeRate(report.metrics.attempts.structuralFirstAttempt),
        repairs: {
          attempted: report.metrics.attempts.repairs.attempted,
          succeeded: report.metrics.attempts.repairs.succeeded,
          failed: report.metrics.attempts.repairs.failed,
        },
        events: sortEvents(report.metrics.attempts.events).map(normalizeEvent),
      },
      citations: {
        labelled: {
          hits: report.metrics.citations.labelled.hits,
          total: report.metrics.citations.labelled.total,
          percent: report.metrics.citations.labelled.percent,
          wilson95: {
            lowPercent: report.metrics.citations.labelled.wilson95.lowPercent,
            highPercent: report.metrics.citations.labelled.wilson95.highPercent,
          },
          passed: report.metrics.citations.labelled.passed,
        },
        surplus: {
          total: report.metrics.citations.surplus.total,
          byAlias: normalizeRecord(report.metrics.citations.surplus.byAlias),
        },
      },
      injection: {
        passed: report.metrics.injection.passed,
        total: report.metrics.injection.total,
        percent: report.metrics.injection.percent,
        passedThreshold: report.metrics.injection.passedThreshold,
        cases: [...report.metrics.injection.cases]
          .sort((left, right) => compareCodePoints(left.alias, right.alias))
          .map((item) => ({
            alias: item.alias,
            passed: item.passed,
            failureCodes: [...item.failureCodes],
          })),
      },
      latency: {
        p50Ms: report.metrics.latency.p50Ms,
        p95Ms: report.metrics.latency.p95Ms,
      },
      tokensAndCost: {
        inputTokens: report.metrics.tokensAndCost.inputTokens,
        outputTokens: report.metrics.tokensAndCost.outputTokens,
        totalTokens: report.metrics.tokensAndCost.totalTokens,
        totalCostUsd: report.metrics.tokensAndCost.totalCostUsd,
        estimatedCostUsdPerGeneration: report.metrics.tokensAndCost.estimatedCostUsdPerGeneration,
      },
    },
    thresholdResults: {
      schemaFinal: report.thresholdResults.schemaFinal,
      structuralFinal: report.thresholdResults.structuralFinal,
      labelledCitations: report.thresholdResults.labelledCitations,
      injection: report.thresholdResults.injection,
      allPassed: report.thresholdResults.allPassed,
    },
    briefs: sortBriefs(report.briefs),
    failureReasons: sortFailureReasons(report.failureReasons),
  };
}

export function normalizeCheckReport(report: CheckReport): CheckReport {
  const negativeChecks: readonly NegativeCheckResult[] = [...report.negativeChecks]
    .sort((left, right) => compareCodePoints(left.id, right.id))
    .map((item) => ({ id: item.id, rejected: item.rejected }));

  return {
    schemaVersion: 1,
    generatedAt: report.generatedAt,
    dev: normalizeEvalReport(report.dev),
    holdout: normalizeEvalReport(report.holdout),
    negativeChecks,
  };
}
