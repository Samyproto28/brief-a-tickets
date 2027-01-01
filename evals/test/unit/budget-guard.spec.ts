import type { LlmRequest, LlmResult } from "@brief-a-tickets/api/eval";
import { describe, expect, it } from "vitest";
import {
  BudgetGuard,
  BudgetStopError,
  formatNanoUsd,
  resolvePricing,
  type BudgetCallRecord,
  type BudgetSnapshot,
  type BudgetStopReason,
  type NanoUsd,
  type ResolvedPricing,
} from "../../src/budget/index.js";

const MODEL = "test/model";
const INPUT_KEY = "EVAL_LLM_PRICE_INPUT_PER_MTOK";
const OUTPUT_KEY = "EVAL_LLM_PRICE_OUTPUT_PER_MTOK";

function makePricing(inputPerMtok = "1", outputPerMtok = "2", model = MODEL): ResolvedPricing {
  return resolvePricing({
    model,
    env: {
      [INPUT_KEY]: inputPerMtok,
      [OUTPUT_KEY]: outputPerMtok,
    },
  });
}

function makeGuard(
  options: {
    readonly maxBudgetUsd?: string;
    readonly inputPerMtok?: string;
    readonly outputPerMtok?: string;
  } = {},
): BudgetGuard {
  return new BudgetGuard({
    maxBudgetUsd: options.maxBudgetUsd ?? "1.000000000",
    pricing: makePricing(options.inputPerMtok ?? "1", options.outputPerMtok ?? "2"),
    model: MODEL,
  });
}

function makeRequest(overrides: Partial<LlmRequest> = {}): LlmRequest {
  return {
    messages: [{ role: "user", content: "abcd" }],
    maxOutputTokens: 10,
    retrieval: { brief: "brief", chunks: [] },
    ...overrides,
  };
}

function expectBudgetStop(action: () => unknown, reason: BudgetStopReason): BudgetStopError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(BudgetStopError);
    if (!(error instanceof BudgetStopError)) {
      throw error;
    }
    expect(error.name).toBe("BudgetStopError");
    expect(error.reason).toBe(reason);
    expect(error.message.length).toBeGreaterThan(0);
    expect(error.cause).toBeUndefined();
    return error;
  }
  throw new Error(`Expected BudgetStopError(${reason})`);
}

describe("BudgetGuard reservation frontier", () => {
  it("estimates input bytes plus 32 tokens per message and reserves two HTTP attempts exactly", () => {
    const guard = makeGuard({ maxBudgetUsd: "0.000257000" });
    guard.beginBrief("brief-a");

    const request = makeRequest({
      messages: [
        { role: "system", content: "é" },
        { role: "user", content: "abc" },
      ],
    });
    const { reservation } = guard.reserve(request);

    // 2 UTF-8 bytes + 3 bytes + 32 * 2 messages = 69 tokens.
    // 69 * 1000 nUSD + 10 * 2000 nUSD = 89_000 per attempt, x2 = 178_000.
    expect(reservation).toBe(178_000n);

    const inFlight: BudgetSnapshot = guard.snapshot();
    expect(inFlight).toEqual({
      maxBudgetUsd: "0.000257000",
      spentUsd: "0.000000000",
      outstandingReservedUsd: "0.000178000",
      peakReservedUsd: "0.000178000",
      totalCalls: 1,
      worstCaseCharged: false,
      complete: true,
      stopReason: null,
    });

    const records: readonly BudgetCallRecord[] = guard.records();
    expect(records).toEqual([
      {
        briefAlias: "brief-a",
        callIndex: 1,
        estimatedInputTokens: 69,
        maxOutputTokens: 10,
        reservedBytes: 178_000n,
        actualInputTokens: null,
        actualOutputTokens: null,
        costUsd: 0n,
        usageComplete: false,
        worstCaseCharged: false,
      },
    ]);

    guard.reconcile(reservation, {
      text: "ok",
      usage: { inputTokens: 69, outputTokens: 5 },
    });

    expect(guard.snapshot()).toEqual({
      maxBudgetUsd: "0.000257000",
      spentUsd: "0.000079000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000178000",
      totalCalls: 1,
      worstCaseCharged: false,
      complete: true,
      stopReason: null,
    });
    expect(guard.records()).toEqual([
      {
        briefAlias: "brief-a",
        callIndex: 1,
        estimatedInputTokens: 69,
        maxOutputTokens: 10,
        reservedBytes: 178_000n,
        actualInputTokens: 69,
        actualOutputTokens: 5,
        costUsd: 79_000n,
        usageComplete: true,
        worstCaseCharged: false,
      },
    ]);

    guard.endBrief();
    guard.beginBrief("brief-b");
    const second = guard.reserve(makeRequest());
    guard.reconcile(second.reservation, {
      text: "ok",
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    expect(guard.records().map((record) => [record.briefAlias, record.callIndex])).toEqual([
      ["brief-a", 1],
      ["brief-b", 1],
    ]);
    expect(guard.snapshot().totalCalls).toBe(2);
    expect(guard.snapshot().peakReservedUsd).toBe("0.000178000");
  });

  it("blocks before creating a record when the cap is 1 nano-USD below the reservation and stays stopped", () => {
    const guard = makeGuard({ maxBudgetUsd: "0.000111999" });
    guard.beginBrief("brief-a");

    expectBudgetStop(() => guard.reserve(makeRequest()), "budget_exceeded");

    expect(guard.snapshot()).toEqual({
      maxBudgetUsd: "0.000111999",
      spentUsd: "0.000000000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000000000",
      totalCalls: 0,
      worstCaseCharged: false,
      complete: false,
      stopReason: "budget_exceeded",
    });
    expect(guard.records()).toEqual([]);

    expectBudgetStop(() => guard.reserve(makeRequest()), "budget_exceeded");
    guard.endBrief();
    guard.beginBrief("brief-b");
    expectBudgetStop(() => guard.reserve(makeRequest()), "budget_exceeded");
    expect(guard.records()).toEqual([]);
  });

  it("rounds each cost component at the 1 nano-USD frontier and multiplies by two attempts", () => {
    const request = makeRequest({
      messages: [{ role: "user", content: "a" }],
      maxOutputTokens: 1,
    });
    // 1 byte + 32 tokens = 33 input tokens; at 1 nUSD/Mtok each component rounds up to 1 nUSD.
    const exactGuard = makeGuard({
      maxBudgetUsd: "0.000000004",
      inputPerMtok: "0.000000001",
      outputPerMtok: "0.000000001",
    });
    exactGuard.beginBrief("brief-a");
    expect(exactGuard.reserve(request).reservation).toBe(4n);
    expect(exactGuard.records()[0]?.reservedBytes).toBe(4n);
    expect(exactGuard.snapshot().peakReservedUsd).toBe("0.000000004");

    const blockedGuard = makeGuard({
      maxBudgetUsd: "0.000000003",
      inputPerMtok: "0.000000001",
      outputPerMtok: "0.000000001",
    });
    blockedGuard.beginBrief("brief-a");
    expectBudgetStop(() => blockedGuard.reserve(request), "budget_exceeded");
    expect(blockedGuard.records()).toEqual([]);
  });

  it("allows a repair call at the exact spent-plus-reservation frontier and blocks it 1 nano-USD below", () => {
    const request = makeRequest();

    const exact = makeGuard({ maxBudgetUsd: "0.000132000" });
    exact.beginBrief("brief-a");
    const firstReservation = exact.reserve(request).reservation;
    exact.reconcile(firstReservation, {
      text: "initial",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    const second = exact.reserve(request);
    expect(second.reservation).toBe(112_000n);
    exact.reconcile(second.reservation, {
      text: "repair",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    expect(exact.snapshot()).toMatchObject({
      spentUsd: "0.000023000",
      totalCalls: 2,
      complete: true,
      stopReason: null,
      outstandingReservedUsd: "0.000000000",
    });

    const blocked = makeGuard({ maxBudgetUsd: "0.000131999" });
    blocked.beginBrief("brief-a");
    const initialReservation = blocked.reserve(request).reservation;
    blocked.reconcile(initialReservation, {
      text: "initial",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    expectBudgetStop(() => blocked.reserve(request), "budget_exceeded");
    expect(blocked.snapshot()).toEqual({
      maxBudgetUsd: "0.000131999",
      spentUsd: "0.000020000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000112000",
      totalCalls: 1,
      worstCaseCharged: false,
      complete: false,
      stopReason: "budget_exceeded",
    });
    expect(blocked.records()).toHaveLength(1);
  });

  it("allows actual cost exactly equal to reservation and cap", () => {
    const guard = makeGuard({ maxBudgetUsd: "0.000112000" });
    guard.beginBrief("brief-a");
    const { reservation } = guard.reserve(makeRequest());
    expect(reservation).toBe(112_000n);

    // 36 input tokens at 1000 nUSD + 38 output tokens at 2000 nUSD = 112_000.
    guard.reconcile(reservation, {
      text: "ok",
      usage: { inputTokens: 36, outputTokens: 38 },
    });

    expect(guard.snapshot()).toMatchObject({
      spentUsd: "0.000112000",
      complete: true,
      stopReason: null,
    });
  });
});

describe("BudgetGuard stop paths", () => {
  it("consumes the full reservation as worst case for missing, partial or invalid usage and stops", () => {
    const usageCases: readonly {
      readonly usage: unknown;
      readonly expectedInput: number | null;
      readonly expectedOutput: number | null;
    }[] = [
      { usage: undefined, expectedInput: null, expectedOutput: null },
      { usage: {}, expectedInput: null, expectedOutput: null },
      { usage: { inputTokens: 12 }, expectedInput: 12, expectedOutput: null },
      { usage: { outputTokens: 7 }, expectedInput: null, expectedOutput: 7 },
      { usage: { inputTokens: -1, outputTokens: 7 }, expectedInput: null, expectedOutput: 7 },
      { usage: { inputTokens: 1.5, outputTokens: 7 }, expectedInput: null, expectedOutput: 7 },
      {
        usage: { inputTokens: Number.NaN, outputTokens: Number.POSITIVE_INFINITY },
        expectedInput: null,
        expectedOutput: null,
      },
      { usage: { inputTokens: "12", outputTokens: 7 }, expectedInput: null, expectedOutput: 7 },
      {
        usage: { inputTokens: Number.MAX_SAFE_INTEGER + 1, outputTokens: 7 },
        expectedInput: null,
        expectedOutput: 7,
      },
    ];

    for (const testCase of usageCases) {
      const guard = makeGuard();
      guard.beginBrief("brief-a");
      const request = makeRequest();
      const { reservation } = guard.reserve(request);
      expect(reservation).toBe(112_000n);
      const result =
        testCase.usage === undefined
          ? { text: "discarded" }
          : { text: "discarded", usage: testCase.usage as LlmResult["usage"] };

      expectBudgetStop(() => guard.reconcile(reservation, result), "usage_missing");

      expect(guard.snapshot()).toEqual({
        maxBudgetUsd: "1.000000000",
        spentUsd: "0.000112000",
        outstandingReservedUsd: "0.000000000",
        peakReservedUsd: "0.000112000",
        totalCalls: 1,
        worstCaseCharged: true,
        complete: false,
        stopReason: "usage_missing",
      });
      expect(guard.records()).toEqual([
        {
          briefAlias: "brief-a",
          callIndex: 1,
          estimatedInputTokens: 36,
          maxOutputTokens: 10,
          reservedBytes: 112_000n,
          actualInputTokens: testCase.expectedInput,
          actualOutputTokens: testCase.expectedOutput,
          costUsd: 112_000n,
          usageComplete: false,
          worstCaseCharged: true,
        },
      ]);

      expectBudgetStop(() => guard.reserve(request), "usage_missing");
      expect(guard.records()).toHaveLength(1);
    }
  });

  it("consumes the full reservation as worst case when the provider fails", () => {
    const guard = makeGuard();
    guard.beginBrief("brief-a");
    const request = makeRequest();
    const { reservation } = guard.reserve(request);

    expectBudgetStop(() => guard.fail(reservation), "provider_error");

    expect(guard.snapshot()).toEqual({
      maxBudgetUsd: "1.000000000",
      spentUsd: "0.000112000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000112000",
      totalCalls: 1,
      worstCaseCharged: true,
      complete: false,
      stopReason: "provider_error",
    });
    expect(guard.records()).toEqual([
      {
        briefAlias: "brief-a",
        callIndex: 1,
        estimatedInputTokens: 36,
        maxOutputTokens: 10,
        reservedBytes: 112_000n,
        actualInputTokens: null,
        actualOutputTokens: null,
        costUsd: 112_000n,
        usageComplete: false,
        worstCaseCharged: true,
      },
    ]);

    expectBudgetStop(() => guard.reserve(request), "provider_error");
    expect(guard.records()).toHaveLength(1);
  });

  it("marks a budget invariant violation when reconciled actual cost exceeds the reservation or cap", () => {
    const cases: readonly { readonly maxBudgetUsd: string; readonly expectedSpent: string }[] = [
      { maxBudgetUsd: "0.010000000", expectedSpent: "0.002036000" },
      { maxBudgetUsd: "0.001000000", expectedSpent: "0.002036000" },
    ];

    for (const testCase of cases) {
      const guard = makeGuard({ maxBudgetUsd: testCase.maxBudgetUsd });
      guard.beginBrief("brief-a");
      const request = makeRequest();
      const { reservation } = guard.reserve(request);
      expect(reservation).toBe(112_000n);

      expectBudgetStop(
        () =>
          guard.reconcile(reservation, {
            text: "too expensive",
            usage: { inputTokens: 36, outputTokens: 1000 },
          }),
        "budget_invariant_violation",
      );

      expect(guard.snapshot()).toEqual({
        maxBudgetUsd: testCase.maxBudgetUsd,
        spentUsd: testCase.expectedSpent,
        outstandingReservedUsd: "0.000000000",
        peakReservedUsd: "0.000112000",
        totalCalls: 1,
        worstCaseCharged: false,
        complete: false,
        stopReason: "budget_invariant_violation",
      });
      expect(guard.records()).toEqual([
        {
          briefAlias: "brief-a",
          callIndex: 1,
          estimatedInputTokens: 36,
          maxOutputTokens: 10,
          reservedBytes: 112_000n,
          actualInputTokens: 36,
          actualOutputTokens: 1000,
          costUsd: 2_036_000n,
          usageComplete: true,
          worstCaseCharged: false,
        },
      ]);

      expectBudgetStop(() => guard.reserve(request), "budget_invariant_violation");
      expect(guard.records()).toHaveLength(1);
    }
  });

  it("allows the in-flight call to settle after detecting a concurrent second reserve, then blocks new calls", () => {
    const guard = makeGuard();
    guard.beginBrief("brief-a");
    const request = makeRequest();
    const { reservation } = guard.reserve(request);

    expectBudgetStop(() => guard.reserve(request), "concurrency_violation");
    expect(guard.snapshot()).toMatchObject({
      outstandingReservedUsd: "0.000112000",
      totalCalls: 1,
      complete: false,
      stopReason: "concurrency_violation",
    });
    expect(guard.records()).toHaveLength(1);

    guard.reconcile(reservation, {
      text: "ok",
      usage: { inputTokens: 10, outputTokens: 5 },
    });

    expect(guard.snapshot()).toEqual({
      maxBudgetUsd: "1.000000000",
      spentUsd: "0.000020000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000112000",
      totalCalls: 1,
      worstCaseCharged: false,
      complete: false,
      stopReason: "concurrency_violation",
    });
    expect(guard.records()).toEqual([
      {
        briefAlias: "brief-a",
        callIndex: 1,
        estimatedInputTokens: 36,
        maxOutputTokens: 10,
        reservedBytes: 112_000n,
        actualInputTokens: 10,
        actualOutputTokens: 5,
        costUsd: 20_000n,
        usageComplete: true,
        worstCaseCharged: false,
      },
    ]);

    expectBudgetStop(() => guard.reserve(request), "concurrency_violation");
    expect(guard.records()).toHaveLength(1);
  });

  it("returns defensive ledger copies", () => {
    const guard = makeGuard();
    guard.beginBrief("brief-a");
    const { reservation } = guard.reserve(makeRequest());
    guard.reconcile(reservation, {
      text: "ok",
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    const copy = guard.records();
    expect(copy).not.toBe(guard.records());
    expect(copy).toEqual(guard.records());
  });
});

describe("BudgetGuard validation", () => {
  it("validates the cap, model-pricing match, brief lifecycle and active brief requirement", () => {
    for (const invalidCap of ["0", "0.000000000", "-1", "1e3", "0.1234567890"]) {
      expect(
        () =>
          new BudgetGuard({
            maxBudgetUsd: invalidCap,
            pricing: makePricing(),
            model: MODEL,
          }),
      ).toThrow(RangeError);
    }

    expect(
      () =>
        new BudgetGuard({
          maxBudgetUsd: "1.000000000",
          pricing: makePricing("1", "2", "test/other-model"),
          model: MODEL,
        }),
    ).toThrow(RangeError);

    const guard = makeGuard();
    expect(() => guard.reserve(makeRequest())).toThrow(
      "BudgetGuard.beginBrief must be called before reserve",
    );

    guard.beginBrief("brief-a");
    expectBudgetStop(() => guard.beginBrief("brief-b"), "concurrency_violation");
    expect(guard.snapshot()).toMatchObject({
      complete: false,
      stopReason: "concurrency_violation",
    });
  });

  it("rejects a reconcile or fail call with no active reservation as an invariant violation", () => {
    const guard = makeGuard();
    guard.beginBrief("brief-a");
    expectBudgetStop(
      () => guard.reconcile(112_000n, { text: "ok", usage: { inputTokens: 1, outputTokens: 1 } }),
      "budget_invariant_violation",
    );
    expect(guard.snapshot()).toMatchObject({
      spentUsd: formatNanoUsd(0n),
      outstandingReservedUsd: formatNanoUsd(0n),
      complete: false,
      stopReason: "budget_invariant_violation",
    });

    const second = makeGuard();
    second.beginBrief("brief-a");
    const oneNano: NanoUsd = 1n;
    expectBudgetStop(() => second.fail(oneNano), "budget_invariant_violation");
  });
});
