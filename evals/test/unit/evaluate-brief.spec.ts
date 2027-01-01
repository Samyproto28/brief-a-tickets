import {
  FakeLlmProvider,
  GenerationPipeline,
  type LlmProvider,
  type LlmResult,
  type RetrievedChunk,
} from "@brief-a-tickets/api/eval";
import type { GenerationResponse } from "@brief-a-tickets/contracts";
import { describe, expect, it } from "vitest";
import {
  BudgetGuard,
  BudgetedLlmProvider,
  formatNanoUsd,
  resolvePricing,
  type BudgetCallRecord,
} from "../../src/budget/index.js";
import type { ObservedBriefRun } from "../../src/metrics/index.js";
import type { Clock } from "../../src/runner/clock.js";
import { evaluateBrief } from "../../src/runner/evaluate-brief.js";

const MODEL = "test/model";
const MAX_BUDGET = "10.000000000";

const CHUNK: RetrievedChunk = {
  chunkId: "chunk-1",
  source: "corpus/music-saas/reglas-de-negocio.md",
  heading: "Reglas > Arrastre",
  content: "El saldo negativo se arrastra al periodo siguiente por artista y moneda.",
  distance: 0,
};

const VALID_TEXT = JSON.stringify({
  tickets: [
    {
      title: "Aplicar arrastre negativo",
      description: "Arrastrar el saldo negativo por artista y moneda.",
      acceptanceCriteria: ["El saldo se arrastra al periodo siguiente."],
      edgeCases: ["Saldo negativo sin pagos."],
      priority: "medium",
      suggestedSchema: "Agregar campo de arrastre por artista y moneda.",
      citations: [
        {
          chunkId: CHUNK.chunkId,
          quote: "El saldo negativo se arrastra al periodo siguiente",
        },
      ],
    },
  ],
});

function makePricing(): ReturnType<typeof resolvePricing> {
  return resolvePricing({
    model: MODEL,
    env: {
      EVAL_LLM_PRICE_INPUT_PER_MTOK: "1",
      EVAL_LLM_PRICE_OUTPUT_PER_MTOK: "2",
    },
  });
}

function makeGuard(maxBudgetUsd = MAX_BUDGET): BudgetGuard {
  return new BudgetGuard({ maxBudgetUsd, pricing: makePricing(), model: MODEL });
}

function makeClock(start = 1000, end = 1375): Clock {
  let calls = 0;
  return {
    now: () => new Date("2026-01-01T00:00:00.000Z"),
    monotonicMs: () => {
      calls += 1;
      return calls === 1 ? start : end;
    },
  };
}

function makeRetrieval(chunks: readonly RetrievedChunk[] = [CHUNK]): {
  retrieve(text: string): Promise<readonly RetrievedChunk[]>;
} {
  return { retrieve: async () => chunks };
}

function makePipeline(
  llm: LlmProvider,
  retrieval: { retrieve(text: string): Promise<readonly RetrievedChunk[]> } = makeRetrieval(),
): GenerationPipeline {
  return new GenerationPipeline({
    llm,
    retrieval,
    model: MODEL,
    maxTickets: 8,
    maxOutputTokens: 1000,
  });
}

function sequenceProvider(
  responses: readonly (string | LlmResult | Error)[],
  counter?: { calls: number },
): LlmProvider {
  let index = 0;
  return {
    async generate(): Promise<LlmResult> {
      if (counter !== undefined) {
        counter.calls += 1;
      }
      const next = responses[Math.min(index, responses.length - 1)];
      index += 1;
      if (next === undefined) {
        throw new Error("Missing scripted response");
      }
      if (next instanceof Error) {
        throw next;
      }
      if (typeof next === "string") {
        return { text: next };
      }
      return next;
    },
  };
}

const VALID_RESULT: LlmResult = {
  text: VALID_TEXT,
  usage: { inputTokens: 10, outputTokens: 5 },
};

function serializeForScan(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) =>
    typeof nested === "bigint" ? nested.toString() : nested,
  );
}

async function runWithProvider(
  provider: LlmProvider,
  options: {
    readonly guard?: BudgetGuard;
    readonly alias?: string;
    readonly kind?: "labelled" | "injection";
    readonly clock?: Clock;
    readonly retrieval?: { retrieve(text: string): Promise<readonly RetrievedChunk[]> };
    readonly observerFactory?: () => { observeAttempt: () => void };
  } = {},
): Promise<ObservedBriefRun> {
  const guard = options.guard ?? makeGuard();
  const pipeline = makePipeline(
    new BudgetedLlmProvider({ inner: provider, guard }),
    options.retrieval,
  );
  return evaluateBrief({
    alias: options.alias ?? "brief-a",
    kind: options.kind ?? "labelled",
    briefText: "Brief sintético con texto suficiente para el pipeline.",
    pipeline,
    guard,
    clock: options.clock ?? makeClock(),
    ...(options.observerFactory !== undefined ? { observerFactory: options.observerFactory } : {}),
  });
}

describe("evaluateBrief", () => {
  it("runs the real pipeline with budget accounting, observer attempts and latency", async () => {
    const guard = makeGuard();
    let extraObserved = 0;
    const provider = new FakeLlmProvider({
      respond: () => VALID_RESULT,
    });

    const result = await runWithProvider(provider, {
      guard,
      alias: "brief-alpha",
      kind: "injection",
      clock: makeClock(1000, 1375),
      observerFactory: () => ({
        observeAttempt: () => {
          extraObserved += 1;
        },
      }),
    });

    expect(result.alias).toBe("brief-alpha");
    expect(result.kind).toBe("injection");
    expect(result.latencyMs).toBe(375);
    expect(result.outcome.ok).toBe(true);
    if (!result.outcome.ok) {
      throw new Error("Expected successful outcome");
    }
    const response: GenerationResponse = result.outcome.response;
    expect(response.meta.repairAttempts).toBe(0);
    expect(response.tickets).toHaveLength(1);
    expect(result.attempts).toEqual([
      {
        attempt: 1,
        trigger: "initial",
        schemaValid: true,
        citationsStructurallyValid: true,
        accepted: true,
        failureCodes: [],
      },
    ]);
    expect(extraObserved).toBe(1);
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0]).toMatchObject({
      briefAlias: "brief-alpha",
      callIndex: 1,
      actualInputTokens: 10,
      actualOutputTokens: 5,
      usageComplete: true,
      worstCaseCharged: false,
    });
    expect(guard.snapshot()).toMatchObject({
      complete: true,
      stopReason: null,
      totalCalls: 1,
    });
    expect(() => guard.beginBrief("next-brief")).not.toThrow();
    guard.endBrief();
  });

  it("records the repair attempt and keeps one full-generation latency", async () => {
    const guard = makeGuard();
    const provider = new FakeLlmProvider({
      respond: (_request, context) => {
        if (context.callIndex === 1) {
          return {
            text: JSON.stringify({
              tickets: [
                {
                  title: "Inválido",
                  description: "Prioridad inválida",
                  acceptanceCriteria: ["Criterio"],
                  edgeCases: ["Borde"],
                  priority: "urgent",
                  suggestedSchema: "Esquema",
                  citations: [{ chunkId: CHUNK.chunkId, quote: "El saldo negativo se arrastra" }],
                },
              ],
            }),
            usage: { inputTokens: 20, outputTokens: 10 },
          };
        }
        return {
          text: VALID_TEXT,
          usage: { inputTokens: 30, outputTokens: 15 },
        };
      },
    });

    const result = await runWithProvider(provider, {
      guard,
      clock: makeClock(200, 560),
    });

    expect(result.latencyMs).toBe(360);
    expect(result.outcome.ok).toBe(true);
    if (!result.outcome.ok) {
      throw new Error("Expected successful repaired outcome");
    }
    expect(result.outcome.response.meta.repairAttempts).toBe(1);
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0]).toMatchObject({
      attempt: 1,
      trigger: "initial",
      schemaValid: false,
      citationsStructurallyValid: false,
      accepted: false,
    });
    expect(result.attempts[0]?.failureCodes).toContain("invalid_value:$.tickets[0].priority");
    expect(result.attempts[1]).toMatchObject({
      attempt: 2,
      trigger: "repair",
      schemaValid: true,
      citationsStructurallyValid: true,
      accepted: true,
      failureCodes: [],
    });
    expect(result.calls.map((call) => call.callIndex)).toEqual([1, 2]);
    expect(result.calls.map((call) => call.costUsd)).toEqual([40_000n, 60_000n]);
  });

  it("returns GENERATION_INVALID after exhausting the single repair and measures latency", async () => {
    const guard = makeGuard();
    const invalid = JSON.stringify({ tickets: [] });
    const provider = new FakeLlmProvider({
      respond: (_request, context) => ({
        text: invalid,
        usage: { inputTokens: context.callIndex, outputTokens: 1 },
      }),
    });

    const result = await runWithProvider(provider, { guard, clock: makeClock(10, 70) });

    expect(result.latencyMs).toBe(60);
    expect(result.outcome).toEqual({ ok: false, errorCode: "GENERATION_INVALID" });
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts.every((attempt) => !attempt.accepted)).toBe(true);
    expect(result.calls).toHaveLength(2);
    expect(guard.snapshot()).toMatchObject({ complete: true, stopReason: null, totalCalls: 2 });
  });

  it("blocks a repair by budget after an invalid first candidate without another provider call", async () => {
    const invalidText = JSON.stringify({ tickets: [] });
    const probe = await runWithProvider(
      new FakeLlmProvider({
        respond: () => ({ text: invalidText, usage: { inputTokens: 5, outputTokens: 2 } }),
      }),
      { guard: makeGuard(), alias: "probe" },
    );
    const firstReservation = probe.calls[0]?.reservedBytes;
    if (firstReservation === undefined) {
      throw new Error("Expected first call reservation");
    }

    let providerCalls = 0;
    const provider: LlmProvider = {
      async generate(): Promise<LlmResult> {
        providerCalls += 1;
        return { text: invalidText, usage: { inputTokens: 5, outputTokens: 2 } };
      },
    };
    const guard = new BudgetGuard({
      maxBudgetUsd: formatNanoUsd(firstReservation),
      pricing: makePricing(),
      model: MODEL,
    });
    const result = await runWithProvider(provider, { guard, clock: makeClock(0, 30) });

    expect(result.outcome).toEqual({ ok: false, errorCode: "BUDGET_EXCEEDED" });
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]).toMatchObject({
      attempt: 1,
      trigger: "initial",
      accepted: false,
    });
    expect(result.calls).toHaveLength(1);
    expect(providerCalls).toBe(1);
    expect(guard.snapshot()).toMatchObject({
      complete: false,
      stopReason: "budget_exceeded",
    });
  });

  it("maps a provider error during repair after an invalid first candidate", async () => {
    const sentinel = ["sentinel", "repair", "provider"].join("_");
    const invalidText = JSON.stringify({ tickets: [] });
    const guard = makeGuard();
    let providerCalls = 0;
    const provider: LlmProvider = {
      async generate(): Promise<LlmResult> {
        providerCalls += 1;
        if (providerCalls === 1) {
          return { text: invalidText, usage: { inputTokens: 10, outputTokens: 5 } };
        }
        throw new Error(sentinel);
      },
    };

    const result = await runWithProvider(provider, { guard, clock: makeClock(0, 40) });

    expect(result.outcome).toEqual({ ok: false, errorCode: "PROVIDER_ERROR" });
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]).toMatchObject({
      attempt: 1,
      trigger: "initial",
      accepted: false,
    });
    expect(result.calls).toHaveLength(2);
    expect(result.calls[1]).toMatchObject({
      callIndex: 2,
      worstCaseCharged: true,
      usageComplete: false,
    });
    expect(serializeForScan(result)).not.toContain(sentinel);
    expect(guard.snapshot()).toMatchObject({
      complete: false,
      stopReason: "provider_error",
    });
  });

  it("maps SERVICE_UNAVAILABLE without calling the provider", async () => {
    const guard = makeGuard();
    const counter = { calls: 0 };
    const provider = sequenceProvider([VALID_RESULT], counter);

    const result = await runWithProvider(provider, {
      guard,
      retrieval: makeRetrieval([]),
      clock: makeClock(50, 120),
    });

    expect(result.outcome).toEqual({ ok: false, errorCode: "SERVICE_UNAVAILABLE" });
    expect(result.latencyMs).toBe(70);
    expect(result.attempts).toEqual([]);
    expect(result.calls).toEqual([]);
    expect(counter.calls).toBe(0);
    expect(guard.snapshot().totalCalls).toBe(0);
  });

  it("maps budget_exceeded before the provider call and keeps empty calls", async () => {
    const guard = makeGuard("0.000001");
    const counter = { calls: 0 };
    const provider = sequenceProvider([VALID_RESULT], counter);

    const result = await runWithProvider(provider, { guard, clock: makeClock(0, 10) });

    expect(result.outcome).toEqual({ ok: false, errorCode: "BUDGET_EXCEEDED" });
    expect(result.latencyMs).toBe(10);
    expect(result.attempts).toEqual([]);
    expect(result.calls).toEqual([]);
    expect(counter.calls).toBe(0);
    expect(guard.snapshot()).toMatchObject({
      complete: false,
      stopReason: "budget_exceeded",
      totalCalls: 0,
    });
  });

  it("maps usage_missing and keeps the worst-case charged call record", async () => {
    const guard = makeGuard();
    const provider = new FakeLlmProvider({
      respond: () => ({ text: VALID_TEXT }),
    });

    const result = await runWithProvider(provider, { guard, clock: makeClock(0, 25) });

    expect(result.outcome).toEqual({ ok: false, errorCode: "USAGE_MISSING" });
    expect(result.latencyMs).toBe(25);
    expect(result.attempts).toEqual([]);
    expect(result.calls).toHaveLength(1);
    const call: BudgetCallRecord | undefined = result.calls[0];
    expect(call).toMatchObject({
      briefAlias: "brief-a",
      callIndex: 1,
      actualInputTokens: null,
      actualOutputTokens: null,
      usageComplete: false,
      worstCaseCharged: true,
    });
    expect(call?.costUsd).toBe(call?.reservedBytes);
    expect(guard.snapshot()).toMatchObject({
      complete: false,
      worstCaseCharged: true,
      stopReason: "usage_missing",
    });
  });

  it("maps provider_error without echoing the raw error message", async () => {
    const guard = makeGuard();
    const sentinel = ["sentinel", "provider", "message"].join("_");
    const provider = sequenceProvider([new Error(sentinel)]);

    const result = await runWithProvider(provider, { guard, clock: makeClock(0, 35) });

    expect(result.outcome).toEqual({ ok: false, errorCode: "PROVIDER_ERROR" });
    expect(result.latencyMs).toBe(35);
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0]).toMatchObject({
      worstCaseCharged: true,
      usageComplete: false,
    });
    expect(serializeForScan(result)).not.toContain(sentinel);
    expect(guard.snapshot()).toMatchObject({
      complete: false,
      stopReason: "provider_error",
    });
  });

  it("maps budget_invariant_violation when actual usage exceeds the reservation", async () => {
    const guard = makeGuard();
    const provider = new FakeLlmProvider({
      respond: () => ({
        text: VALID_TEXT,
        usage: { inputTokens: 1_000_000, outputTokens: 1 },
      }),
    });

    const result = await runWithProvider(provider, { guard });

    expect(result.outcome).toEqual({ ok: false, errorCode: "BUDGET_INVARIANT_VIOLATION" });
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0]).toMatchObject({
      actualInputTokens: 1_000_000,
      actualOutputTokens: 1,
      usageComplete: true,
      worstCaseCharged: false,
    });
    expect(guard.snapshot().stopReason).toBe("budget_invariant_violation");
  });

  it("maps concurrency_violation when another brief is active and leaves it active", async () => {
    const guard = makeGuard();
    guard.beginBrief("outer-brief");
    const counter = { calls: 0 };
    const provider = sequenceProvider([VALID_RESULT], counter);

    const result = await runWithProvider(provider, { guard, clock: makeClock(10, 40) });

    expect(result.outcome).toEqual({ ok: false, errorCode: "CONCURRENCY_VIOLATION" });
    expect(result.latencyMs).toBe(30);
    expect(result.attempts).toEqual([]);
    expect(result.calls).toEqual([]);
    expect(counter.calls).toBe(0);
    expect(guard.snapshot().stopReason).toBe("concurrency_violation");
    expect(() => guard.endBrief()).not.toThrow();
  });

  it("maps unknown failures to a sanitized static code and still measures latency", async () => {
    const guard = makeGuard();
    const sentinel = ["sentinel", "retrieval", "failure"].join("_");
    const provider = sequenceProvider([VALID_RESULT]);

    const result = await runWithProvider(provider, {
      guard,
      clock: makeClock(100, 180),
      retrieval: {
        retrieve: async () => {
          throw new Error(sentinel);
        },
      },
    });

    expect(result.outcome).toEqual({ ok: false, errorCode: "UNKNOWN_ERROR" });
    expect(result.latencyMs).toBe(80);
    expect(serializeForScan(result)).not.toContain(sentinel);
    expect(guard.snapshot().stopReason).toBeNull();
  });

  it("slices calls per brief from a shared guard with 1-based call indexes", async () => {
    const guard = makeGuard();
    const firstProvider = sequenceProvider([VALID_RESULT]);
    const secondProvider = sequenceProvider([
      { text: VALID_TEXT, usage: { inputTokens: 11, outputTokens: 6 } },
    ]);

    const first = await runWithProvider(firstProvider, { guard, alias: "brief-a" });
    const second = await runWithProvider(secondProvider, { guard, alias: "brief-b" });

    expect(first.calls).toHaveLength(1);
    expect(first.calls[0]).toMatchObject({ briefAlias: "brief-a", callIndex: 1 });
    expect(second.calls).toHaveLength(1);
    expect(second.calls[0]).toMatchObject({ briefAlias: "brief-b", callIndex: 1 });
    expect(guard.records()).toHaveLength(2);
    expect(guard.snapshot().totalCalls).toBe(2);
  });
});
