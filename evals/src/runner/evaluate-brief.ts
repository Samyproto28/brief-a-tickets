import {
  GenerationPipeline,
  GenerationPipelineError,
  type GenerationAttemptObservation,
  type GenerationObserver,
} from "@brief-a-tickets/api/eval";
import type { GenerationResponse } from "@brief-a-tickets/contracts";
import {
  BudgetStopError,
  type BudgetCallRecord,
  type BudgetGuard,
  type BudgetStopReason,
} from "../budget/index.js";
import type { Clock } from "./clock.js";

export interface BriefRunResult {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly outcome:
    | { readonly ok: true; readonly response: GenerationResponse }
    | { readonly ok: false; readonly errorCode: string };
  readonly attempts: readonly GenerationAttemptObservation[];
  readonly latencyMs: number;
  readonly calls: readonly BudgetCallRecord[];
}

export interface EvaluateBriefInput {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly briefText: string;
  readonly pipeline: GenerationPipeline;
  readonly guard: BudgetGuard;
  readonly clock: Clock;
  readonly observerFactory?: () => GenerationObserver;
}

const STOP_REASON_ERROR_CODES: Record<BudgetStopReason, string> = {
  budget_exceeded: "BUDGET_EXCEEDED",
  usage_missing: "USAGE_MISSING",
  provider_error: "PROVIDER_ERROR",
  budget_invariant_violation: "BUDGET_INVARIANT_VIOLATION",
  concurrency_violation: "CONCURRENCY_VIOLATION",
};

const UNKNOWN_ERROR_CODE = "UNKNOWN_ERROR";

export async function evaluateBrief(input: EvaluateBriefInput): Promise<BriefRunResult> {
  const attempts: GenerationAttemptObservation[] = [];
  let extraObserver: GenerationObserver | undefined;
  const observer: GenerationObserver = {
    observeAttempt(observation: GenerationAttemptObservation): void {
      attempts.push(observation);
      extraObserver?.observeAttempt(observation);
    },
  };

  const startTime = input.clock.monotonicMs();
  const recordsStart = input.guard.records().length;
  let briefBegan = false;
  let response: GenerationResponse | undefined;
  let errorCode: string | undefined;

  try {
    extraObserver = input.observerFactory?.();
    input.guard.beginBrief(input.alias);
    briefBegan = true;
    response = await input.pipeline.generate(input.briefText, observer);
  } catch (error) {
    errorCode = mapErrorCode(error);
  } finally {
    if (briefBegan) {
      input.guard.endBrief();
    }
  }

  const endTime = input.clock.monotonicMs();
  const latencyMs = Math.max(0, endTime - startTime);
  const calls = input.guard.records().slice(recordsStart);
  const outcome: BriefRunResult["outcome"] =
    errorCode === undefined && response !== undefined
      ? { ok: true, response }
      : { ok: false, errorCode: errorCode ?? UNKNOWN_ERROR_CODE };

  return {
    alias: input.alias,
    kind: input.kind,
    outcome,
    attempts,
    latencyMs,
    calls,
  };
}

function mapErrorCode(error: unknown): string {
  if (error instanceof GenerationPipelineError) {
    return error.code;
  }
  if (error instanceof BudgetStopError) {
    return STOP_REASON_ERROR_CODES[error.reason] ?? UNKNOWN_ERROR_CODE;
  }
  return UNKNOWN_ERROR_CODE;
}
