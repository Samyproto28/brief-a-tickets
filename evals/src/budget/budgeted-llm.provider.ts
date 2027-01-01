import type { LlmProvider, LlmRequest, LlmResult } from "@brief-a-tickets/api/eval";
import { BudgetGuard, BudgetStopError } from "./budget-guard.js";

export class BudgetedLlmProvider implements LlmProvider {
  private readonly inner: LlmProvider;
  private readonly guard: BudgetGuard;
  private readonly maxHttpAttempts: 1 | 2;

  constructor(options: {
    readonly inner: LlmProvider;
    readonly guard: BudgetGuard;
    readonly maxHttpAttempts?: 1 | 2;
  }) {
    const attempts: number = options.maxHttpAttempts ?? 2;
    if (attempts !== 1 && attempts !== 2) {
      throw new RangeError("maxHttpAttempts must be 1 or 2");
    }
    this.inner = options.inner;
    this.guard = options.guard;
    this.maxHttpAttempts = attempts === 1 ? 1 : 2;
  }

  async generate(request: LlmRequest): Promise<LlmResult> {
    const { reservation } = this.guard.reserve(request, this.maxHttpAttempts);
    let result: LlmResult;
    try {
      result = await this.inner.generate(request);
    } catch {
      this.guard.fail(reservation);
      throw new BudgetStopError("provider_error");
    }
    this.guard.reconcile(reservation, result);
    return result;
  }
}
