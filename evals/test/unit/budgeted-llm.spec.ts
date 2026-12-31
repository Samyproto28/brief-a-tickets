import {
  OpenRouterLlmProvider,
  ProviderError,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
} from "@brief-a-tickets/api/eval";
import { describe, expect, it, vi } from "vitest";
import {
  BudgetGuard,
  BudgetStopError,
  BudgetedLlmProvider,
  resolvePricing,
  type BudgetStopReason,
} from "../../src/budget/index.js";

const MODEL = "test/model";
const INPUT_KEY = "EVAL_LLM_PRICE_INPUT_PER_MTOK";
const OUTPUT_KEY = "EVAL_LLM_PRICE_OUTPUT_PER_MTOK";

function makeGuard(
  maxBudgetUsd = "1.000000000",
  inputPerMtok = "1",
  outputPerMtok = "2",
  model = MODEL,
): BudgetGuard {
  return new BudgetGuard({
    maxBudgetUsd,
    pricing: resolvePricing({
      model,
      env: {
        [INPUT_KEY]: inputPerMtok,
        [OUTPUT_KEY]: outputPerMtok,
      },
    }),
    model,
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

async function expectStop(
  action: () => Promise<unknown>,
  reason: BudgetStopReason,
): Promise<BudgetStopError> {
  try {
    await action();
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

class ScriptedProvider implements LlmProvider {
  calls = 0;
  private readonly handler: (callIndex: number) => LlmResult | Promise<LlmResult>;

  constructor(handler: (callIndex: number) => LlmResult | Promise<LlmResult>) {
    this.handler = handler;
  }

  async generate(): Promise<LlmResult> {
    this.calls += 1;
    return this.handler(this.calls);
  }
}

describe("BudgetedLlmProvider", () => {
  it("reserves, reconciles complete usage and returns the inner result", async () => {
    const guard = makeGuard();
    guard.beginBrief("brief-a");
    const inner = new ScriptedProvider(() => ({
      text: "ok",
      usage: { inputTokens: 10, outputTokens: 5 },
    }));
    const provider = new BudgetedLlmProvider({ inner, guard });

    const result = await provider.generate(makeRequest());

    expect(result).toEqual({ text: "ok", usage: { inputTokens: 10, outputTokens: 5 } });
    expect(inner.calls).toBe(1);
    expect(guard.snapshot()).toEqual({
      maxBudgetUsd: "1.000000000",
      spentUsd: "0.000020000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000112000",
      totalCalls: 1,
      worstCaseCharged: false,
      complete: true,
      stopReason: null,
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
  });

  it("rejects without returning text when usage is missing or partial and charges the worst case", async () => {
    const results: readonly LlmResult[] = [
      { text: "SENTINEL_RESPONSE_06" },
      { text: "SENTINEL_RESPONSE_06", usage: { inputTokens: 10 } },
    ];

    for (const result of results) {
      const guard = makeGuard();
      guard.beginBrief("brief-a");
      const inner = new ScriptedProvider(() => result);
      const provider = new BudgetedLlmProvider({ inner, guard });

      await expectStop(() => provider.generate(makeRequest()), "usage_missing");

      expect(inner.calls).toBe(1);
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
      expect(guard.records()[0]).toMatchObject({
        costUsd: 112_000n,
        usageComplete: false,
        worstCaseCharged: true,
      });

      await expectStop(() => provider.generate(makeRequest()), "usage_missing");
      expect(inner.calls).toBe(1);
    }
  });

  it("converts an inner provider error into a BudgetStopError and charges the worst case", async () => {
    const guard = makeGuard();
    guard.beginBrief("brief-a");
    const inner = new ScriptedProvider(() => {
      throw new ProviderError("http_error");
    });
    const provider = new BudgetedLlmProvider({ inner, guard });

    const error = await expectStop(() => provider.generate(makeRequest()), "provider_error");

    expect(error).not.toBeInstanceOf(ProviderError);
    expect(inner.calls).toBe(1);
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

    await expectStop(() => provider.generate(makeRequest()), "provider_error");
    expect(inner.calls).toBe(1);
  });

  it("never calls the inner provider when the reservation is 1 nano-USD above the cap", async () => {
    const guard = makeGuard("0.000111999");
    guard.beginBrief("brief-a");
    const inner = new ScriptedProvider(() => ({
      text: "should not run",
      usage: { inputTokens: 1, outputTokens: 1 },
    }));
    const provider = new BudgetedLlmProvider({ inner, guard });

    await expectStop(() => provider.generate(makeRequest()), "budget_exceeded");

    expect(inner.calls).toBe(0);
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
  });

  it("detects overlapping generator calls with an async provider and never overlaps two inner calls", async () => {
    const guard = makeGuard();
    guard.beginBrief("brief-a");
    let releaseInner: (() => void) | undefined;
    const innerGate = new Promise<void>((resolve) => {
      releaseInner = resolve;
    });
    let concurrent = 0;
    let maxConcurrent = 0;
    let innerCalls = 0;
    const inner: LlmProvider = {
      async generate() {
        innerCalls += 1;
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await innerGate;
        concurrent -= 1;
        return { text: "ok", usage: { inputTokens: 10, outputTokens: 5 } };
      },
    };
    const provider = new BudgetedLlmProvider({ inner, guard });

    const first = provider.generate(makeRequest());
    await Promise.resolve();
    expect(innerCalls).toBe(1);

    await expectStop(() => provider.generate(makeRequest()), "concurrency_violation");
    expect(innerCalls).toBe(1);
    expect(maxConcurrent).toBe(1);
    expect(guard.snapshot()).toMatchObject({
      outstandingReservedUsd: "0.000112000",
      totalCalls: 1,
      complete: false,
      stopReason: "concurrency_violation",
    });

    releaseInner?.();
    await expect(first).resolves.toEqual({
      text: "ok",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    expect(innerCalls).toBe(1);
    expect(maxConcurrent).toBe(1);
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

    await expectStop(() => provider.generate(makeRequest()), "concurrency_violation");
    expect(innerCalls).toBe(1);
  });

  it("passes initial and repair calls through the same guard with per-brief indexes at the exact cap frontier", async () => {
    const guard = makeGuard("0.000132000");
    guard.beginBrief("brief-a");
    const inner = new ScriptedProvider((callIndex) =>
      callIndex === 1
        ? { text: "initial", usage: { inputTokens: 10, outputTokens: 5 } }
        : { text: "repair", usage: { inputTokens: 20, outputTokens: 5 } },
    );
    const provider = new BudgetedLlmProvider({ inner, guard });

    await expect(provider.generate(makeRequest())).resolves.toEqual({
      text: "initial",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    await expect(provider.generate(makeRequest())).resolves.toEqual({
      text: "repair",
      usage: { inputTokens: 20, outputTokens: 5 },
    });

    expect(inner.calls).toBe(2);
    expect(guard.snapshot()).toEqual({
      maxBudgetUsd: "0.000132000",
      spentUsd: "0.000050000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000112000",
      totalCalls: 2,
      worstCaseCharged: false,
      complete: true,
      stopReason: null,
    });
    expect(guard.records().map((record) => [record.callIndex, record.costUsd])).toEqual([
      [1, 20_000n],
      [2, 30_000n],
    ]);
  });

  it("blocks a repair call 1 nano-USD below the frontier and stops before the inner provider", async () => {
    const guard = makeGuard("0.000131999");
    guard.beginBrief("brief-a");
    const inner = new ScriptedProvider(() => ({
      text: "initial",
      usage: { inputTokens: 10, outputTokens: 5 },
    }));
    const provider = new BudgetedLlmProvider({ inner, guard });

    await expect(provider.generate(makeRequest())).resolves.toEqual({
      text: "initial",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    await expectStop(() => provider.generate(makeRequest()), "budget_exceeded");

    expect(inner.calls).toBe(1);
    expect(guard.snapshot()).toEqual({
      maxBudgetUsd: "0.000131999",
      spentUsd: "0.000020000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000112000",
      totalCalls: 1,
      worstCaseCharged: false,
      complete: false,
      stopReason: "budget_exceeded",
    });
    expect(guard.records()).toHaveLength(1);
  });

  it("supports one HTTP attempt and rejects invalid maxHttpAttempts values", async () => {
    const oneAttemptGuard = makeGuard("0.000056000");
    oneAttemptGuard.beginBrief("brief-a");
    const oneAttemptInner = new ScriptedProvider(() => ({
      text: "ok",
      usage: { inputTokens: 10, outputTokens: 5 },
    }));
    const oneAttemptProvider = new BudgetedLlmProvider({
      inner: oneAttemptInner,
      guard: oneAttemptGuard,
      maxHttpAttempts: 1,
    });

    await expect(oneAttemptProvider.generate(makeRequest())).resolves.toEqual({
      text: "ok",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    expect(oneAttemptGuard.records()[0]?.reservedBytes).toBe(56_000n);
    expect(oneAttemptGuard.snapshot().peakReservedUsd).toBe("0.000056000");

    const twoAttemptGuard = makeGuard("0.000056000");
    twoAttemptGuard.beginBrief("brief-a");
    const twoAttemptProvider = new BudgetedLlmProvider({
      inner: oneAttemptInner,
      guard: twoAttemptGuard,
    });
    await expectStop(() => twoAttemptProvider.generate(makeRequest()), "budget_exceeded");
    expect(oneAttemptInner.calls).toBe(1);

    for (const invalid of [0, 3, 1.5, Number.NaN]) {
      expect(
        () =>
          new BudgetedLlmProvider({
            inner: oneAttemptInner,
            guard: oneAttemptGuard,
            maxHttpAttempts: invalid as unknown as 1 | 2,
          }),
      ).toThrow(RangeError);
    }
  });
});

describe("BudgetedLlmProvider with the real OpenRouter adapter", () => {
  const PRICED_MODEL = "test/priced-model";
  const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

  function openRouterRequest(): LlmRequest {
    return {
      messages: [{ role: "user", content: "Brief" }],
      maxOutputTokens: 10,
      retrieval: { brief: "Brief", chunks: [] },
    };
  }

  function openRouterGuard(maxBudgetUsd: string): BudgetGuard {
    const guard = makeGuard(maxBudgetUsd, "1", "2", PRICED_MODEL);
    guard.beginBrief("brief-a");
    return guard;
  }

  function makeOpenRouter(
    fetchImpl: (url: string, init: RequestInit) => Promise<Response>,
    sleep: (ms: number) => Promise<void>,
  ): OpenRouterLlmProvider {
    return new OpenRouterLlmProvider({
      apiKey: "test-eval-key",
      model: PRICED_MODEL,
      timeoutMs: 5_000,
      maxOutputTokens: 10,
      fetchImpl,
      sleep,
    });
  }

  function successResponse(): Response {
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "ok after retry" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  it("allows a 429 then 200 retry at the exact two-attempt reservation and reconciles usage", async () => {
    // "Brief" = 5 bytes + 32 = 37 input tokens; 37 * 1000 + 10 * 2000 = 57_000 per attempt;
    // two attempts = 114_000 nano-USD = 0.000114 USD.
    const guard = openRouterGuard("0.000114");
    const calls: { readonly url: string; readonly init: RequestInit }[] = [];
    const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
      calls.push({ url, init });
      return calls.length === 1 ? new Response("rate limited", { status: 429 }) : successResponse();
    };
    const sleep = vi.fn(async (_ms: number) => {});
    const globalFetch = vi.spyOn(globalThis, "fetch");
    try {
      const provider = new BudgetedLlmProvider({
        inner: makeOpenRouter(fetchImpl, sleep),
        guard,
      });

      const result = await provider.generate(openRouterRequest());

      expect(result).toEqual({
        text: "ok after retry",
        usage: { inputTokens: 10, outputTokens: 5 },
      });
      expect(calls).toHaveLength(2);
      expect(calls[0]?.url).toBe(OPENROUTER_URL);
      expect(calls[0]?.init.method).toBe("POST");
      expect(sleep).toHaveBeenCalledTimes(1);
      expect(sleep).toHaveBeenCalledWith(250);
      expect(globalFetch).not.toHaveBeenCalled();
      expect(guard.snapshot()).toEqual({
        maxBudgetUsd: "0.000114000",
        spentUsd: "0.000020000",
        outstandingReservedUsd: "0.000000000",
        peakReservedUsd: "0.000114000",
        totalCalls: 1,
        worstCaseCharged: false,
        complete: true,
        stopReason: null,
      });
      expect(guard.records()).toEqual([
        {
          briefAlias: "brief-a",
          callIndex: 1,
          estimatedInputTokens: 37,
          maxOutputTokens: 10,
          reservedBytes: 114_000n,
          actualInputTokens: 10,
          actualOutputTokens: 5,
          costUsd: 20_000n,
          usageComplete: true,
          worstCaseCharged: false,
        },
      ]);
    } finally {
      globalFetch.mockRestore();
    }
  });

  it("blocks 1 nano-USD below the two-attempt reservation before any fetch", async () => {
    const guard = openRouterGuard("0.000113999");
    const fetchImpl = vi.fn(async () => successResponse());
    const sleep = vi.fn(async (_ms: number) => {});
    const globalFetch = vi.spyOn(globalThis, "fetch");
    try {
      const provider = new BudgetedLlmProvider({
        inner: makeOpenRouter(fetchImpl, sleep),
        guard,
      });

      await expectStop(() => provider.generate(openRouterRequest()), "budget_exceeded");

      expect(fetchImpl).not.toHaveBeenCalled();
      expect(sleep).not.toHaveBeenCalled();
      expect(globalFetch).not.toHaveBeenCalled();
      expect(guard.records()).toEqual([]);
      expect(guard.snapshot()).toEqual({
        maxBudgetUsd: "0.000113999",
        spentUsd: "0.000000000",
        outstandingReservedUsd: "0.000000000",
        peakReservedUsd: "0.000000000",
        totalCalls: 0,
        worstCaseCharged: false,
        complete: false,
        stopReason: "budget_exceeded",
      });
    } finally {
      globalFetch.mockRestore();
    }
  });

  it("consumes the full two-attempt reservation when both HTTP attempts fail", async () => {
    const guard = openRouterGuard("0.000114");
    const calls: string[] = [];
    const fetchImpl = async (): Promise<Response> => {
      calls.push("attempt");
      return new Response("upstream error", { status: 429 });
    };
    const sleep = vi.fn(async (_ms: number) => {});
    const provider = new BudgetedLlmProvider({
      inner: makeOpenRouter(fetchImpl, sleep),
      guard,
    });

    await expectStop(() => provider.generate(openRouterRequest()), "provider_error");

    expect(calls).toHaveLength(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(250);
    expect(guard.snapshot()).toEqual({
      maxBudgetUsd: "0.000114000",
      spentUsd: "0.000114000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.000114000",
      totalCalls: 1,
      worstCaseCharged: true,
      complete: false,
      stopReason: "provider_error",
    });
    expect(guard.records()).toEqual([
      {
        briefAlias: "brief-a",
        callIndex: 1,
        estimatedInputTokens: 37,
        maxOutputTokens: 10,
        reservedBytes: 114_000n,
        actualInputTokens: null,
        actualOutputTokens: null,
        costUsd: 114_000n,
        usageComplete: false,
        worstCaseCharged: true,
      },
    ]);
  });
});
