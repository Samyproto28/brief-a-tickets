import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OpenRouterLlmProvider,
  ProviderError,
  type LlmFetch,
  type LlmRequest,
  type OpenRouterLlmProviderOptions,
  type PromptMessage,
} from "../../src/llm/index.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const SENTINEL_KEY = "test-sentinel-key";
const SENTINEL_PROMPT = "SENTINEL_PROMPT_b2c1";
const SENTINEL_MESSAGE = "SENTINEL_MESSAGE_f7a8";
const SENTINEL_BRIEF = "SENTINEL_BRIEF_d4e5";
const SENTINEL_CONTENT = "SENTINEL_CHUNK_CONTENT_e5f6";
const SENTINEL_BODY = "SENTINEL_RESPONSE_BODY_7a8b";
const SENTINEL_QUERY = "SENTINEL_QUERY_c3d4";
const LEAK_SENTINELS = [
  SENTINEL_KEY,
  SENTINEL_PROMPT,
  SENTINEL_MESSAGE,
  SENTINEL_BRIEF,
  SENTINEL_CONTENT,
  SENTINEL_BODY,
  SENTINEL_QUERY,
  "Bearer",
] as const;

interface CapturedCall {
  readonly url: string;
  readonly init: RequestInit;
}

const consoleMethods = ["log", "info", "warn", "error", "debug", "trace"] as const;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  consoleSpies = consoleMethods.map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );
});

afterEach(() => {
  vi.useRealTimers();
  for (const spy of consoleSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  consoleSpies = [];
});

function makeRequest(overrides: Partial<LlmRequest> = {}): LlmRequest {
  return {
    messages: [
      { role: "system", content: SENTINEL_PROMPT },
      { role: "user", content: `Brief: ${SENTINEL_MESSAGE}` },
    ],
    maxOutputTokens: 200,
    retrieval: {
      brief: SENTINEL_BRIEF,
      chunks: [
        {
          chunkId: "chunk-1",
          source: "corpus/music-saas/reglas-de-negocio.md",
          heading: "Regalías",
          content: SENTINEL_CONTENT,
          distance: 0.1,
        },
      ],
    },
    ...overrides,
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeProvider(
  overrides: Partial<OpenRouterLlmProviderOptions> = {},
): OpenRouterLlmProvider {
  return new OpenRouterLlmProvider({
    apiKey: SENTINEL_KEY,
    model: "google/gemma-4-26b-a4b-it:free",
    timeoutMs: 5_000,
    maxOutputTokens: 3500,
    fetchImpl: async () => jsonResponse({ choices: [{ message: { content: "ok" } }] }),
    sleep: async () => {},
    ...overrides,
  });
}

function createFetch(
  handler: (call: CapturedCall, index: number) => Response | Promise<Response>,
): { calls: CapturedCall[]; fetchImpl: LlmFetch } {
  const calls: CapturedCall[] = [];
  const fetchImpl: LlmFetch = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  return { calls, fetchImpl };
}

function expectProviderError(error: unknown, reason: string): void {
  expect(error).toBeInstanceOf(ProviderError);
  const providerError = error as ProviderError;
  expect(providerError.name).toBe("ProviderError");
  expect(providerError.reason).toBe(reason);
  expect(providerError.message).toBe("Provider error");
  expect(providerError.cause).toBeUndefined();

  const surfaces = [
    String(providerError),
    providerError.message,
    providerError.stack ?? "",
    JSON.stringify(providerError),
    inspect(providerError),
  ];
  for (const sentinel of LEAK_SENTINELS) {
    for (const surface of surfaces) {
      expect(surface).not.toContain(sentinel);
    }
  }
}

async function caughtError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected promise to reject");
}

describe("OpenRouterLlmProvider", () => {
  it("sends the exact OpenAI-compatible request with pinned model and no extra fields", async () => {
    const request = makeRequest({
      messages: [
        { role: "system", content: SENTINEL_PROMPT },
        {
          role: "user",
          content: `Brief: ${SENTINEL_MESSAGE}`,
          extra: "SENTINEL_MESSAGE_EXTRA",
        } as PromptMessage,
      ],
    });
    const { calls, fetchImpl } = createFetch(() =>
      jsonResponse({ choices: [{ message: { content: "ok" } }] }),
    );
    const provider = makeProvider({ fetchImpl });

    const result = await provider.generate(request);

    expect(result).toEqual({ text: "ok" });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.url).toBe(OPENROUTER_URL);
    expect(call?.init.method).toBe("POST");
    expect(call?.init.headers).toEqual({
      Authorization: `Bearer ${SENTINEL_KEY}`,
      "Content-Type": "application/json",
    });
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);

    const rawBody = typeof call?.init.body === "string" ? call.init.body : "";
    const body = JSON.parse(rawBody) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model"]);
    expect(body.model).toBe("google/gemma-4-26b-a4b-it:free");
    expect(body.max_tokens).toBe(200);
    expect(body.messages).toEqual([
      { role: "system", content: SENTINEL_PROMPT },
      { role: "user", content: `Brief: ${SENTINEL_MESSAGE}` },
    ]);
    expect(rawBody).not.toContain(SENTINEL_BRIEF);
    expect(rawBody).not.toContain(SENTINEL_CONTENT);
    expect(rawBody).not.toContain("retrieval");
    expect(rawBody).not.toContain("SENTINEL_MESSAGE_EXTRA");
  });

  it("sends reasoning max_tokens only when configured and reuses the exact body on retry", async () => {
    const sleep = vi.fn(async () => {});
    const { calls, fetchImpl } = createFetch((_call, index) =>
      index === 0
        ? new Response(SENTINEL_BODY, { status: 429 })
        : jsonResponse({ choices: [{ message: { content: "ok after retry" } }] }),
    );
    const provider = makeProvider({ reasoningMaxTokens: 64, fetchImpl, sleep });

    const result = await provider.generate(makeRequest());

    expect(result.text).toBe("ok after retry");
    expect(calls).toHaveLength(2);
    expect(calls[0]?.init.body).toBe(calls[1]?.init.body);
    for (const call of calls) {
      const rawBody = typeof call.init.body === "string" ? call.init.body : "";
      const body = JSON.parse(rawBody) as Record<string, unknown>;
      expect(body).toEqual({
        model: "google/gemma-4-26b-a4b-it:free",
        messages: [
          { role: "system", content: SENTINEL_PROMPT },
          { role: "user", content: `Brief: ${SENTINEL_MESSAGE}` },
        ],
        max_tokens: 200,
        reasoning: { max_tokens: 64 },
      });
    }
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("accepts and serializes Number.MAX_SAFE_INTEGER as reasoning.max_tokens", async () => {
    const { calls, fetchImpl } = createFetch(() =>
      jsonResponse({ choices: [{ message: { content: "ok" } }] }),
    );
    const provider = makeProvider({ reasoningMaxTokens: Number.MAX_SAFE_INTEGER, fetchImpl });

    await provider.generate(makeRequest());

    const rawBody = calls[0]?.init.body;
    const body = JSON.parse(typeof rawBody === "string" ? rawBody : "{}") as Record<
      string,
      unknown
    >;
    expect(body.reasoning).toEqual({ max_tokens: Number.MAX_SAFE_INTEGER });
  });

  it("rejects invalid reasoningMaxTokens at construction with a static message", () => {
    for (const invalid of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      let caught: unknown;
      try {
        makeProvider({ reasoningMaxTokens: invalid });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(RangeError);
      if (!(caught instanceof RangeError)) {
        throw caught;
      }
      expect(caught.message).toBe("reasoningMaxTokens must be a positive safe integer");
    }
  });

  it("bounds max_tokens by the min of request and config and falls back to config for invalid values", async () => {
    const cases: readonly {
      readonly request: number;
      readonly config: number;
      readonly expected: number;
    }[] = [
      { request: 100, config: 3500, expected: 100 },
      { request: 5000, config: 3500, expected: 3500 },
      { request: 100, config: 250, expected: 100 },
      { request: 900, config: 250, expected: 250 },
      { request: 0, config: 3500, expected: 3500 },
      { request: -1, config: 3500, expected: 3500 },
      { request: Number.NaN, config: 3500, expected: 3500 },
      { request: Number.POSITIVE_INFINITY, config: 3500, expected: 3500 },
      { request: 1.5, config: 3500, expected: 3500 },
    ];

    for (const testCase of cases) {
      const { calls, fetchImpl } = createFetch(() =>
        jsonResponse({ choices: [{ message: { content: "ok" } }] }),
      );
      const provider = makeProvider({
        maxOutputTokens: testCase.config,
        fetchImpl,
      });

      await provider.generate(makeRequest({ maxOutputTokens: testCase.request }));

      const rawBody = calls[0]?.init.body;
      const body = JSON.parse(typeof rawBody === "string" ? rawBody : "{}") as Record<
        string,
        unknown
      >;
      expect(body.max_tokens).toBe(testCase.expected);
    }
  });

  it("returns raw content for 2xx, including non-JSON and empty strings", async () => {
    const rawText = `${SENTINEL_BODY} not json`;
    const nonJson = createFetch(() =>
      jsonResponse({ choices: [{ message: { content: rawText } }] }),
    );
    const nonJsonResult = await makeProvider({ fetchImpl: nonJson.fetchImpl }).generate(
      makeRequest(),
    );
    expect(nonJsonResult).toEqual({ text: rawText });
    expect("usage" in nonJsonResult).toBe(false);

    const empty = createFetch(() => jsonResponse({ choices: [{ message: { content: "" } }] }));
    const emptyResult = await makeProvider({ fetchImpl: empty.fetchImpl }).generate(makeRequest());
    expect(emptyResult).toEqual({ text: "" });
    expect("usage" in emptyResult).toBe(false);
  });

  it("maps usage tokens only when finite and non-negative and omits invalid fields", async () => {
    const cases: readonly {
      readonly usage: unknown;
      readonly expectedUsage?: Record<string, number>;
    }[] = [
      {
        usage: { prompt_tokens: 12, completion_tokens: 34, total_tokens: 46 },
        expectedUsage: { inputTokens: 12, outputTokens: 34 },
      },
      {
        usage: { prompt_tokens: 12, completion_tokens: -1 },
        expectedUsage: { inputTokens: 12 },
      },
      {
        usage: { prompt_tokens: "12", completion_tokens: 0 },
        expectedUsage: { outputTokens: 0 },
      },
      {
        usage: { prompt_tokens: -1, completion_tokens: null },
      },
      {
        usage: { prompt_tokens: Number.NaN, completion_tokens: Number.POSITIVE_INFINITY },
      },
      {
        usage: null,
      },
      {
        usage: { prompt_tokens: 5 },
        expectedUsage: { inputTokens: 5 },
      },
    ];

    for (const testCase of cases) {
      const { fetchImpl } = createFetch(() =>
        jsonResponse({
          choices: [{ message: { content: "raw content" } }],
          usage: testCase.usage,
        }),
      );
      const result = await makeProvider({ fetchImpl }).generate(makeRequest());

      if (testCase.expectedUsage === undefined) {
        expect(result).toEqual({ text: "raw content" });
        expect("usage" in result).toBe(false);
      } else {
        expect(result.text).toBe("raw content");
        expect(result.usage).toEqual(testCase.expectedUsage);
        expect(Object.keys(result.usage ?? {}).sort()).toEqual(
          Object.keys(testCase.expectedUsage).sort(),
        );
      }
    }
  });

  it("supports plain response mocks with json() and rejects non-finite usage", async () => {
    const response = {
      status: 200,
      json: async () => ({
        choices: [{ message: { content: "from json mock" } }],
        usage: { prompt_tokens: Number.NaN, completion_tokens: Number.POSITIVE_INFINITY },
      }),
    } as unknown as Response;
    const fetchImpl: LlmFetch = async () => response;

    const result = await makeProvider({ fetchImpl }).generate(makeRequest());

    expect(result).toEqual({ text: "from json mock" });
    expect("usage" in result).toBe(false);
  });

  it("retries once after HTTP 429 with a 250 ms backoff and succeeds on the second response", async () => {
    const sleep = vi.fn(async () => {});
    const { calls, fetchImpl } = createFetch((_call, index) =>
      index === 0
        ? new Response(SENTINEL_BODY, { status: 429 })
        : jsonResponse({ choices: [{ message: { content: "ok after retry" } }] }),
    );

    const result = await makeProvider({ fetchImpl, sleep }).generate(makeRequest());

    expect(result.text).toBe("ok after retry");
    expect(calls).toHaveLength(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(250);
  });

  it.each([429, 500] as const)(
    "stops after retrying HTTP %i once and throws a static http_error",
    async (status) => {
      const sleep = vi.fn(async () => {});
      const { calls, fetchImpl } = createFetch(() => new Response(SENTINEL_BODY, { status }));

      const error = await caughtError(makeProvider({ fetchImpl, sleep }).generate(makeRequest()));

      expectProviderError(error, "http_error");
      expect(calls).toHaveLength(2);
      expect(sleep).toHaveBeenCalledTimes(1);
      expect(sleep).toHaveBeenCalledWith(250);
    },
  );

  it("does not retry other 4xx responses", async () => {
    for (const status of [400, 401, 404, 422]) {
      const sleep = vi.fn(async () => {});
      const { calls, fetchImpl } = createFetch(() => new Response(SENTINEL_BODY, { status }));

      const error = await caughtError(makeProvider({ fetchImpl, sleep }).generate(makeRequest()));

      expectProviderError(error, "http_error");
      expect(calls).toHaveLength(1);
      expect(sleep).not.toHaveBeenCalled();
    }
  });

  it("does not retry unclassified network errors and maps them to http_error", async () => {
    const sleep = vi.fn(async () => {});
    let calls = 0;
    const fetchImpl: LlmFetch = async () => {
      calls += 1;
      throw new TypeError(`network failure ${SENTINEL_BODY}`);
    };

    const error = await caughtError(makeProvider({ fetchImpl, sleep }).generate(makeRequest()));

    expectProviderError(error, "http_error");
    expect(calls).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("does not classify a spontaneous AbortError as a timeout", async () => {
    const sleep = vi.fn(async () => {});
    let calls = 0;
    const fetchImpl: LlmFetch = async () => {
      calls += 1;
      throw Object.assign(new Error(SENTINEL_BODY), { name: "AbortError" });
    };

    const error = await caughtError(makeProvider({ fetchImpl, sleep }).generate(makeRequest()));

    expectProviderError(error, "http_error");
    expect(calls).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("times out attempts that ignore abort, aborts signals, retries once and clears timers", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const fetchImpl: LlmFetch = async (_url, init) => {
      if (init.signal) {
        signals.push(init.signal);
      }
      return new Promise<Response>(() => {});
    };
    const sleep = vi.fn(async () => {});

    const promise = makeProvider({ timeoutMs: 1_000, fetchImpl, sleep }).generate(makeRequest());
    const rejection = promise.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    const error = await rejection;

    expectProviderError(error, "timeout");
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(signals[0]).not.toBe(signals[1]);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(250);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("classifies an AbortError caused by our timeout as timeout and clears timers", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    let calls = 0;
    const fetchImpl: LlmFetch = (_url, init) => {
      calls += 1;
      const signal = init.signal;
      if (!signal) {
        return new Promise<Response>(() => {});
      }
      signals.push(signal);
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(Object.assign(new Error(SENTINEL_BODY), { name: "AbortError" }));
        });
      });
    };
    const sleep = vi.fn(async () => {});

    const promise = makeProvider({ timeoutMs: 1_000, fetchImpl, sleep }).generate(makeRequest());
    const rejection = promise.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    const error = await rejection;

    expectProviderError(error, "timeout");
    expect(calls).toBe(2);
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(250);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("race-guards a hanging response body read and times out", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const fetchImpl: LlmFetch = async (_url, init) => {
      if (init.signal) {
        signals.push(init.signal);
      }
      return {
        status: 200,
        text: () => new Promise<string>(() => {}),
      } as unknown as Response;
    };
    const sleep = vi.fn(async () => {});

    const promise = makeProvider({ timeoutMs: 1_000, fetchImpl, sleep }).generate(makeRequest());
    const rejection = promise.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    const error = await rejection;

    expectProviderError(error, "timeout");
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(250);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the timeout timer on success", async () => {
    vi.useFakeTimers();
    const { fetchImpl } = createFetch(() =>
      jsonResponse({ choices: [{ message: { content: "ok" } }] }),
    );

    const result = await makeProvider({ timeoutMs: 5_000, fetchImpl }).generate(makeRequest());

    expect(result.text).toBe("ok");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits 250 ms through the default timer before retrying", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchImpl: LlmFetch = async () => {
      calls += 1;
      return calls === 1
        ? new Response(SENTINEL_BODY, { status: 429 })
        : jsonResponse({ choices: [{ message: { content: "ok" } }] });
    };
    const provider = new OpenRouterLlmProvider({
      apiKey: SENTINEL_KEY,
      model: "google/gemma-4-26b-a4b-it:free",
      timeoutMs: 5_000,
      maxOutputTokens: 3500,
      fetchImpl,
    });

    const promise = provider.generate(makeRequest());
    await vi.advanceTimersByTimeAsync(249);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    const result = await promise;

    expect(result.text).toBe("ok");
    expect(calls).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports invalid JSON and invalid envelopes as invalid_response without retry", async () => {
    const invalidCases: readonly (() => Response)[] = [
      () => new Response(`{not-json ${SENTINEL_BODY}`, { status: 200 }),
      () => jsonResponse(SENTINEL_BODY),
      () => jsonResponse(null),
      () => jsonResponse({}),
      () => jsonResponse([]),
      () => jsonResponse({ choices: [] }),
      () => jsonResponse({ choices: [null] }),
      () => jsonResponse({ choices: [{}] }),
      () => jsonResponse({ choices: [{ message: {} }] }),
      () => jsonResponse({ choices: [{ message: { content: 42 } }] }),
      () => jsonResponse({ choices: [{ message: { content: null } }] }),
      () => jsonResponse({ choices: [{ message: { content: { text: "x" } } }] }),
    ];

    for (const makeResponse of invalidCases) {
      const sleep = vi.fn(async () => {});
      const { calls, fetchImpl } = createFetch(() => makeResponse());
      const error = await caughtError(makeProvider({ fetchImpl, sleep }).generate(makeRequest()));

      expectProviderError(error, "invalid_response");
      expect(calls).toHaveLength(1);
      expect(sleep).not.toHaveBeenCalled();
    }
  });

  it("fails closed on missing or blank keys before any fetch or sleep", async () => {
    for (const apiKey of [undefined, "", "   "]) {
      const fetchImpl = vi.fn(async () =>
        jsonResponse({ choices: [{ message: { content: "should not run" } }] }),
      );
      const sleep = vi.fn(async () => {});
      const provider = makeProvider({ apiKey, fetchImpl, sleep });

      const error = await caughtError(provider.generate(makeRequest()));

      expectProviderError(error, "http_error");
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(sleep).not.toHaveBeenCalled();
    }
  });

  it("uses the current globalThis.fetch when no fetchImpl is injected", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      capturedUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      capturedInit = init;
      return jsonResponse({ choices: [{ message: { content: "from global fetch" } }] });
    });
    try {
      const provider = makeProvider({ fetchImpl: undefined, sleep: async () => {} });

      const result = await provider.generate(makeRequest());

      expect(result.text).toBe("from global fetch");
      expect(capturedUrl).toBe(OPENROUTER_URL);
      expect(capturedInit?.method).toBe("POST");
      expect(capturedInit?.headers).toEqual({
        Authorization: `Bearer ${SENTINEL_KEY}`,
        "Content-Type": "application/json",
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
