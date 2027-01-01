import type { BudgetStopReason } from "../budget/index.js";
import type { InjectionCaseResult } from "../metrics/injection.js";
import { THRESHOLDS } from "../metrics/thresholds.js";

export type EvalMode = "check" | "real";
export type EvalSet = "dev" | "holdout";
export type RunStatus = "passed" | "failed" | "partial";

export interface EvalRunConfig {
  readonly mode: EvalMode;
  readonly set: EvalSet;
  readonly model: string;
  readonly promptVersion: string;
  readonly chunkSize: number;
  readonly chunkOverlap: number;
  readonly topK: number;
  readonly embedding: {
    readonly provider: "fake" | "local";
    readonly model: string;
    readonly dimension: 384;
    readonly costUsdPerMtok: string;
  };
  readonly prices: {
    readonly inputUsdPerMtok: string;
    readonly outputUsdPerMtok: string;
  };
  readonly maxBudgetUsd: string;
  readonly maxTickets: number;
  readonly maxOutputTokens: number;
  readonly concurrency: 1;
}

export interface RateMetric {
  readonly passed: number;
  readonly total: number;
  readonly percent: number;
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

export interface BriefRow {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly status: "ok" | "failed" | "partial";
  readonly schemaFinal: boolean;
  readonly schemaFirstAttempt: boolean;
  readonly structuralFinal: boolean;
  readonly structuralFirstAttempt: boolean;
  readonly repairsAttempted: number;
  readonly repairsSucceeded: number;
  readonly labelledHits: number;
  readonly labelledTotal: number;
  readonly surplusCitations: number;
  readonly latencyMs: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: string;
  readonly callCount: number;
}

export interface BudgetReport {
  readonly maxBudgetUsd: string;
  readonly spentUsd: string;
  readonly outstandingReservedUsd: string;
  readonly peakReservedUsd: string;
  readonly totalCalls: number;
  readonly worstCaseCharged: boolean;
  readonly complete: boolean;
  readonly stopReason: BudgetStopReason | null;
}

export interface EvalReport {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly status: RunStatus;
  readonly complete: boolean;
  readonly stopReason: string | null;
  readonly config: EvalRunConfig;
  readonly thresholds: typeof THRESHOLDS;
  readonly budget: BudgetReport;
  readonly metrics: {
    readonly attempts: {
      readonly schemaFinal: RateMetric;
      readonly schemaFirstAttempt: RateMetric;
      readonly structuralFinal: RateMetric;
      readonly structuralFirstAttempt: RateMetric;
      readonly repairs: {
        readonly attempted: number;
        readonly succeeded: number;
        readonly failed: number;
      };
      readonly events: readonly AttemptEventRow[];
    };
    readonly citations: {
      readonly labelled: {
        readonly hits: number;
        readonly total: number;
        readonly percent: number;
        readonly wilson95: { readonly lowPercent: number; readonly highPercent: number };
        readonly passed: boolean;
      };
      readonly surplus: {
        readonly total: number;
        readonly byAlias: Readonly<Record<string, number>>;
      };
    };
    readonly injection: {
      readonly passed: number;
      readonly total: number;
      readonly percent: number;
      readonly passedThreshold: boolean;
      readonly cases: readonly InjectionCaseResult[];
    };
    readonly latency: {
      readonly p50Ms: number | null;
      readonly p95Ms: number | null;
    };
    readonly tokensAndCost: {
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly totalTokens: number;
      readonly totalCostUsd: string;
      readonly estimatedCostUsdPerGeneration: string | null;
    };
  };
  readonly thresholdResults: {
    readonly schemaFinal: boolean;
    readonly structuralFinal: boolean;
    readonly labelledCitations: boolean;
    readonly injection: boolean;
    readonly allPassed: boolean;
  };
  readonly briefs: readonly BriefRow[];
  readonly failureReasons: readonly FailureReasonCode[];
}

export type FailureReasonCode =
  | "BUDGET_EXCEEDED"
  | "USAGE_MISSING"
  | "PROVIDER_ERROR"
  | "BUDGET_INVARIANT_VIOLATION"
  | "SCHEMA_FINAL_BELOW_100"
  | "STRUCTURAL_FINAL_BELOW_100"
  | "LABELLED_CITATIONS_BELOW_85"
  | "INJECTION_FAILED"
  | "LEAK_DETECTED";

export interface NegativeCheckResult {
  readonly id: string;
  readonly rejected: true;
}

export interface CheckReport {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly dev: EvalReport;
  readonly holdout: EvalReport;
  readonly negativeChecks: readonly NegativeCheckResult[];
}
