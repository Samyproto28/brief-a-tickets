import type { LlmRequest, LlmResult } from "@brief-a-tickets/api/eval";
import { costForTokens, formatNanoUsd, parseUsdToNanoUsd, type NanoUsd } from "./money.js";
import type { ResolvedPricing } from "./pricing.js";

export type BudgetStopReason =
  | "budget_exceeded"
  | "usage_missing"
  | "provider_error"
  | "budget_invariant_violation"
  | "concurrency_violation";

export interface BudgetCallRecord {
  readonly briefAlias: string;
  readonly callIndex: number;
  readonly estimatedInputTokens: number;
  readonly maxOutputTokens: number;
  readonly reservedBytes: NanoUsd;
  readonly actualInputTokens: number | null;
  readonly actualOutputTokens: number | null;
  readonly costUsd: NanoUsd;
  readonly usageComplete: boolean;
  readonly worstCaseCharged: boolean;
}

export interface BudgetSnapshot {
  readonly maxBudgetUsd: string;
  readonly spentUsd: string;
  readonly outstandingReservedUsd: string;
  readonly peakReservedUsd: string;
  readonly totalCalls: number;
  readonly worstCaseCharged: boolean;
  readonly complete: boolean;
  readonly stopReason: BudgetStopReason | null;
}

const BUDGET_STOP_MESSAGES: Record<BudgetStopReason, string> = {
  budget_exceeded: "Budget exceeded",
  usage_missing: "LLM usage missing or incomplete",
  provider_error: "LLM provider error",
  budget_invariant_violation: "Budget invariant violation",
  concurrency_violation: "Concurrent budget call detected",
};

export class BudgetStopError extends Error {
  readonly reason: BudgetStopReason;

  constructor(reason: BudgetStopReason) {
    super(BUDGET_STOP_MESSAGES[reason]);
    this.name = "BudgetStopError";
    this.reason = reason;
  }
}

interface ActiveReservation {
  readonly reservation: NanoUsd;
  readonly recordIndex: number;
}

const TOKENS_PER_MESSAGE = 32;

export class BudgetGuard {
  private readonly maxBudget: NanoUsd;
  private readonly pricing: ResolvedPricing;
  private readonly ledger: BudgetCallRecord[] = [];
  private spent: NanoUsd = 0n;
  private outstanding: NanoUsd = 0n;
  private peakReserved: NanoUsd = 0n;
  private activeBriefAlias: string | null = null;
  private briefCallCount = 0;
  private active: ActiveReservation | null = null;
  private stopReason: BudgetStopReason | null = null;
  private complete = true;
  private worstCaseCharged = false;

  constructor(options: {
    readonly maxBudgetUsd: string;
    readonly pricing: ResolvedPricing;
    readonly model: string;
  }) {
    if (options.pricing.model !== options.model) {
      throw new RangeError("Budget guard model does not match pricing model");
    }
    this.maxBudget = parseUsdToNanoUsd(options.maxBudgetUsd, { allowZero: false });
    this.pricing = options.pricing;
  }

  beginBrief(alias: string): void {
    if (this.activeBriefAlias !== null) {
      this.markStopped("concurrency_violation");
      throw new BudgetStopError("concurrency_violation");
    }
    this.activeBriefAlias = alias;
    this.briefCallCount = 0;
  }

  endBrief(): void {
    this.activeBriefAlias = null;
    this.briefCallCount = 0;
  }

  reserve(request: LlmRequest, maxHttpAttempts: 1 | 2 = 2): { readonly reservation: NanoUsd } {
    if (maxHttpAttempts !== 1 && maxHttpAttempts !== 2) {
      throw new RangeError("maxHttpAttempts must be 1 or 2");
    }
    if (this.stopReason !== null) {
      throw new BudgetStopError(this.stopReason);
    }
    if (this.active !== null) {
      this.markStopped("concurrency_violation");
      throw new BudgetStopError("concurrency_violation");
    }
    const briefAlias = this.activeBriefAlias;
    if (briefAlias === null) {
      throw new Error("BudgetGuard.beginBrief must be called before reserve");
    }

    const estimatedInputTokens = estimateInputTokens(request);
    const inputCost = costForTokens(estimatedInputTokens, this.pricing.inputNanoUsdPerMtok);
    const outputCost = costForTokens(request.maxOutputTokens, this.pricing.outputNanoUsdPerMtok);
    const perAttemptCost = inputCost + outputCost;
    const reservation = perAttemptCost * BigInt(maxHttpAttempts);

    if (this.spent + this.outstanding + reservation > this.maxBudget) {
      this.markStopped("budget_exceeded");
      throw new BudgetStopError("budget_exceeded");
    }

    this.briefCallCount += 1;
    this.ledger.push({
      briefAlias,
      callIndex: this.briefCallCount,
      estimatedInputTokens,
      maxOutputTokens: request.maxOutputTokens,
      reservedBytes: reservation,
      actualInputTokens: null,
      actualOutputTokens: null,
      costUsd: 0n,
      usageComplete: false,
      worstCaseCharged: false,
    });
    const recordIndex = this.ledger.length - 1;

    this.outstanding += reservation;
    if (this.outstanding > this.peakReserved) {
      this.peakReserved = this.outstanding;
    }
    this.active = { reservation, recordIndex };

    return { reservation };
  }

  reconcile(reservation: NanoUsd, result: LlmResult): void {
    const active = this.settleActive(reservation);
    const inputTokens = validTokenCount(result.usage?.inputTokens);
    const outputTokens = validTokenCount(result.usage?.outputTokens);

    if (inputTokens === null || outputTokens === null) {
      this.chargeWorstCase(active, inputTokens, outputTokens);
      this.markStopped("usage_missing");
      throw new BudgetStopError("usage_missing");
    }

    const actualCost =
      costForTokens(inputTokens, this.pricing.inputNanoUsdPerMtok) +
      costForTokens(outputTokens, this.pricing.outputNanoUsdPerMtok);
    const nextSpent = this.spent + actualCost;
    const invariantViolated = actualCost > active.reservation || nextSpent > this.maxBudget;

    this.spent = nextSpent;
    this.updateRecord(active.recordIndex, {
      actualInputTokens: inputTokens,
      actualOutputTokens: outputTokens,
      costUsd: actualCost,
      usageComplete: true,
      worstCaseCharged: false,
    });

    if (invariantViolated) {
      this.markStopped("budget_invariant_violation");
      throw new BudgetStopError("budget_invariant_violation");
    }
  }

  fail(reservation: NanoUsd): void {
    const active = this.settleActive(reservation);
    this.chargeWorstCase(active, null, null);
    this.markStopped("provider_error");
    throw new BudgetStopError("provider_error");
  }

  snapshot(): BudgetSnapshot {
    return {
      maxBudgetUsd: formatNanoUsd(this.maxBudget),
      spentUsd: formatNanoUsd(this.spent),
      outstandingReservedUsd: formatNanoUsd(this.outstanding),
      peakReservedUsd: formatNanoUsd(this.peakReserved),
      totalCalls: this.ledger.length,
      worstCaseCharged: this.worstCaseCharged,
      complete: this.complete,
      stopReason: this.stopReason,
    };
  }

  records(): readonly BudgetCallRecord[] {
    return [...this.ledger];
  }

  private settleActive(reservation: NanoUsd): ActiveReservation {
    const active = this.active;
    if (active === null || active.reservation !== reservation) {
      this.markStopped("budget_invariant_violation");
      throw new BudgetStopError("budget_invariant_violation");
    }
    this.active = null;
    this.outstanding -= active.reservation;
    return active;
  }

  private chargeWorstCase(
    active: ActiveReservation,
    actualInputTokens: number | null,
    actualOutputTokens: number | null,
  ): void {
    this.spent += active.reservation;
    this.worstCaseCharged = true;
    this.updateRecord(active.recordIndex, {
      actualInputTokens,
      actualOutputTokens,
      costUsd: active.reservation,
      usageComplete: false,
      worstCaseCharged: true,
    });
  }

  private updateRecord(
    recordIndex: number,
    update: Pick<
      BudgetCallRecord,
      "actualInputTokens" | "actualOutputTokens" | "costUsd" | "usageComplete" | "worstCaseCharged"
    >,
  ): void {
    const existing = this.ledger[recordIndex];
    if (existing === undefined) {
      throw new Error("Budget ledger record is missing");
    }
    this.ledger[recordIndex] = { ...existing, ...update };
  }

  private markStopped(reason: BudgetStopReason): void {
    this.complete = false;
    if (this.stopReason === null) {
      this.stopReason = reason;
    }
  }
}

function estimateInputTokens(request: LlmRequest): number {
  let totalBytes = 0;
  for (const message of request.messages) {
    totalBytes += Buffer.byteLength(message.content, "utf8");
  }
  const total = totalBytes + TOKENS_PER_MESSAGE * request.messages.length;
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new RangeError("Estimated input token count is invalid");
  }
  return total;
}

function validTokenCount(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
    ? value
    : null;
}
