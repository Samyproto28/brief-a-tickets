import type { BudgetStopReason } from "./budget-guard.js";

export const BUDGET_STOP_FAILURE_REASONS = {
  budget_exceeded: "BUDGET_EXCEEDED",
  usage_missing: "USAGE_MISSING",
  provider_error: "PROVIDER_ERROR",
  budget_invariant_violation: "BUDGET_INVARIANT_VIOLATION",
  concurrency_violation: "BUDGET_INVARIANT_VIOLATION",
} as const satisfies Record<BudgetStopReason, string>;

export const BUDGET_STOP_ERROR_CODES = {
  budget_exceeded: "BUDGET_EXCEEDED",
  usage_missing: "USAGE_MISSING",
  provider_error: "PROVIDER_ERROR",
  budget_invariant_violation: "BUDGET_INVARIANT_VIOLATION",
  concurrency_violation: "CONCURRENCY_VIOLATION",
} as const satisfies Record<BudgetStopReason, string>;

export function isBudgetStopReason(value: string | null): value is BudgetStopReason {
  return value !== null && Object.hasOwn(BUDGET_STOP_FAILURE_REASONS, value);
}
