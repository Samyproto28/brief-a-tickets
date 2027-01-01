import "reflect-metadata";
import { ticketSetSchema } from "@brief-a-tickets/contracts";
import type { INestApplication } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import {
  ConfigValidationError,
  parseConfig,
  type AppConfig,
  type EnvSource,
} from "../../src/config/index.js";
import {
  FakeLlmProvider,
  LLM_PROVIDER,
  OpenRouterLlmProvider,
  ProviderError,
  createLlmProvider,
  type LlmFetch,
  type LlmProvider,
  type LlmRequest,
} from "../../src/llm/index.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:1/brief_a_tickets";
const BASE_ENV: EnvSource = {
  DATABASE_URL: UNREACHABLE_DATABASE_URL,
  DIRECT_URL: UNREACHABLE_DATABASE_URL,
  WEB_ORIGIN: "http://localhost:3000",
};

const request: LlmRequest = {
  messages: [{ role: "user", content: "Brief de prueba para la fábrica de proveedores." }],
  maxOutputTokens: 100,
  retrieval: {
    brief: "Brief de prueba para la fábrica de proveedores.",
    chunks: [
      {
        chunkId: "chunk-1",
        source: "corpus/music-saas/reglas-de-negocio.md",
        heading: "Regalías",
        content: "Los regalos se liquidan por trimestre según las ventas netas.",
        distance: 0.2,
      },
    ],
  },
};

const apps: INestApplication[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

function testConfig(overrides: EnvSource = {}): AppConfig {
  return parseConfig({ ...BASE_ENV, ...overrides });
}

function expectConfigError(source: EnvSource): ConfigValidationError {
  try {
    parseConfig(source);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigValidationError);
    return error as ConfigValidationError;
  }
  throw new Error("Expected parseConfig to throw ConfigValidationError");
}

async function caughtError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected promise to reject");
}

function jsonResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("createLlmProvider", () => {
  it("returns FakeLlmProvider for fake", () => {
    const provider = createLlmProvider(testConfig({ LLM_PROVIDER: "fake" }));

    expect(provider).toBeInstanceOf(FakeLlmProvider);
    expect(provider).not.toBeInstanceOf(OpenRouterLlmProvider);
  });

  it("passes configured MAX_TICKETS from AppConfig to the default fake provider", async () => {
    const usableChunks = Array.from({ length: 10 }, (_value, index) => ({
      chunkId: `chunk-${index + 1}`,
      source: "corpus/music-saas/reglas-de-negocio.md",
      heading: `Sección ${index + 1}`,
      content: `Contenido citable número ${index + 1} con detalle suficiente para una cita real.`,
      distance: 0.2,
    }));
    const requestWithTenChunks: LlmRequest = {
      ...request,
      retrieval: { brief: request.retrieval.brief, chunks: usableChunks },
    };

    const configured = createLlmProvider(testConfig({ LLM_PROVIDER: "fake", MAX_TICKETS: "3" }));
    const configuredResult = await configured.generate(requestWithTenChunks);
    expect(ticketSetSchema.parse(JSON.parse(configuredResult.text)).tickets).toHaveLength(3);

    const defaulted = createLlmProvider(testConfig({ LLM_PROVIDER: "fake" }));
    const defaultResult = await defaulted.generate(requestWithTenChunks);
    expect(ticketSetSchema.parse(JSON.parse(defaultResult.text)).tickets).toHaveLength(8);
  });

  it("returns OpenRouterLlmProvider without a key when generation is disabled in local, staging and production", async () => {
    const configs = [
      testConfig({ APP_ENV: "local", LLM_PROVIDER: "openrouter" }),
      testConfig({ APP_ENV: "staging", LLM_PROVIDER: "openrouter" }),
      testConfig({
        APP_ENV: "production",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
      }),
    ];

    for (const config of configs) {
      expect(config.flags.generationEnabled).toBe(false);
      expect(config.llm.apiKeyDemo).toBeUndefined();
      const fetchImpl = vi.fn(async () => {
        throw new Error("fetch should not be called without a key");
      });
      const sleep = vi.fn(async () => {});

      const provider = createLlmProvider(config, { fetchImpl, sleep });

      expect(provider).toBeInstanceOf(OpenRouterLlmProvider);
      expect(provider).not.toBeInstanceOf(FakeLlmProvider);
      const error = await caughtError(provider.generate(request));
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).reason).toBe("http_error");
      expect((error as ProviderError).message).toBe("Provider error");
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(sleep).not.toHaveBeenCalled();
    }
  });

  it("throws exhaustively for an unsupported provider value without falling back to fake", () => {
    const base = testConfig({ LLM_PROVIDER: "fake" });
    const invalidConfig: AppConfig = {
      ...base,
      llm: { ...base.llm, provider: "unsupported-provider" as never },
    };

    expect(() => createLlmProvider(invalidConfig)).toThrow(
      "Unsupported LLM provider: unsupported-provider",
    );
  });

  it("requires OPENROUTER_API_KEY_DEMO only when generation is enabled with openrouter", () => {
    for (const key of [undefined, "", "   "]) {
      const error = expectConfigError({
        ...BASE_ENV,
        APP_ENV: "staging",
        GENERATION_ENABLED: "true",
        LLM_PROVIDER: "openrouter",
        OPENROUTER_API_KEY_DEMO: key,
      });
      expect(error.issues.map((issue) => issue.path)).toEqual(["OPENROUTER_API_KEY_DEMO"]);
    }

    const productionError = expectConfigError({
      ...BASE_ENV,
      APP_ENV: "production",
      GENERATION_ENABLED: "true",
      LLM_PROVIDER: "openrouter",
      EMBEDDINGS_PROVIDER: "local",
    });
    expect(productionError.issues.map((issue) => issue.path)).toEqual(["OPENROUTER_API_KEY_DEMO"]);

    for (const source of [
      { ...BASE_ENV, APP_ENV: "local", LLM_PROVIDER: "openrouter" },
      { ...BASE_ENV, APP_ENV: "staging", LLM_PROVIDER: "openrouter" },
      {
        ...BASE_ENV,
        APP_ENV: "production",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
      },
    ]) {
      const config = parseConfig(source);
      expect(config.flags.generationEnabled).toBe(false);
      expect(config.llm.apiKeyDemo).toBeUndefined();
      expect(createLlmProvider(config)).toBeInstanceOf(OpenRouterLlmProvider);
    }

    const enabled = parseConfig({
      ...BASE_ENV,
      APP_ENV: "staging",
      GENERATION_ENABLED: "true",
      LLM_PROVIDER: "openrouter",
      OPENROUTER_API_KEY_DEMO: "demo-key-placeholder",
    });
    expect(enabled.llm.apiKeyDemo).toBe("demo-key-placeholder");
    expect(createLlmProvider(enabled)).toBeInstanceOf(OpenRouterLlmProvider);
  });

  it("forwards config values and injected fetch/sleep to OpenRouterLlmProvider", async () => {
    const config = testConfig({
      APP_ENV: "local",
      GENERATION_ENABLED: "true",
      LLM_PROVIDER: "openrouter",
      OPENROUTER_API_KEY_DEMO: "factory-key-placeholder",
      LLM_MODEL: "custom/model",
      LLM_TIMEOUT_MS: "1234",
      MAX_OUTPUT_TOKENS: "250",
    });
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl: LlmFetch = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse("factory ok");
    };
    const sleep = vi.fn(async () => {});

    const provider = createLlmProvider(config, { fetchImpl, sleep });
    const result = await provider.generate({ ...request, maxOutputTokens: 999 });

    expect(result.text).toBe("factory ok");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(calls[0]?.init.headers).toEqual({
      Authorization: "Bearer factory-key-placeholder",
      "Content-Type": "application/json",
    });
    const body = JSON.parse(
      typeof calls[0]?.init.body === "string" ? calls[0].init.body : "{}",
    ) as Record<string, unknown>;
    expect(body.model).toBe("custom/model");
    expect(body.max_tokens).toBe(250);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("wires optional LLM_REASONING_MAX_TOKENS into the OpenRouter request body only when set", async () => {
    const requestBodyFor = async (overrides: EnvSource): Promise<Record<string, unknown>> => {
      const config = testConfig({
        APP_ENV: "local",
        GENERATION_ENABLED: "true",
        LLM_PROVIDER: "openrouter",
        OPENROUTER_API_KEY_DEMO: "factory-key-placeholder",
        ...overrides,
      });
      const calls: string[] = [];
      const fetchImpl: LlmFetch = async (_url, init) => {
        calls.push(typeof init.body === "string" ? init.body : "");
        return jsonResponse("factory ok");
      };
      const provider = createLlmProvider(config, { fetchImpl, sleep: async () => {} });

      await provider.generate(request);

      expect(calls).toHaveLength(1);
      return JSON.parse(calls[0] ?? "{}") as Record<string, unknown>;
    };

    const withoutCap = await requestBodyFor({});
    expect(Object.keys(withoutCap).sort()).toEqual(["max_tokens", "messages", "model"]);

    for (const empty of ["", "   "]) {
      const absentCap = await requestBodyFor({ LLM_REASONING_MAX_TOKENS: empty });
      expect(Object.keys(absentCap).sort()).toEqual(["max_tokens", "messages", "model"]);
    }

    const withCap = await requestBodyFor({ LLM_REASONING_MAX_TOKENS: "64" });
    expect(withCap).toEqual({
      model: "google/gemma-4-26b-a4b-it:free",
      messages: [{ role: "user", content: request.messages[0]?.content }],
      max_tokens: 100,
      reasoning: { max_tokens: 64 },
    });
  });

  it("resolves injected fake and real providers through createApp without network or DB", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network should not be called");
    });
    try {
      const injectedFake = new FakeLlmProvider({ respond: () => "injected fake" });
      const fakeApp = await createApp(testConfig({ APP_ENV: "test" }), {
        llmProvider: injectedFake,
      });
      apps.push(fakeApp);
      await fakeApp.init();
      const resolvedFake = fakeApp.get<LlmProvider>(LLM_PROVIDER);
      expect(resolvedFake).toBe(injectedFake);
      expect((await resolvedFake.generate(request)).text).toBe("injected fake");

      let realCalls = 0;
      const injectedReal = new OpenRouterLlmProvider({
        apiKey: undefined,
        model: "google/gemma-4-26b-a4b-it:free",
        timeoutMs: 1_000,
        maxOutputTokens: 3500,
        fetchImpl: async () => {
          realCalls += 1;
          return jsonResponse("network should not be called");
        },
      });
      const realApp = await createApp(
        testConfig({ APP_ENV: "local", LLM_PROVIDER: "openrouter" }),
        { llmProvider: injectedReal },
      );
      apps.push(realApp);
      await realApp.init();
      const resolvedReal = realApp.get<LlmProvider>(LLM_PROVIDER);
      expect(resolvedReal).toBe(injectedReal);
      const error = await caughtError(resolvedReal.generate(request));
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).reason).toBe("http_error");
      expect(realCalls).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("resolves default factory instances through createApp without network or DB", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network should not be called");
    });
    try {
      const fakeApp = await createApp(testConfig({ APP_ENV: "test" }));
      apps.push(fakeApp);
      await fakeApp.init();
      const defaultFake = fakeApp.get<LlmProvider>(LLM_PROVIDER);
      expect(defaultFake).toBeInstanceOf(FakeLlmProvider);
      expect((await defaultFake.generate(request)).text.length).toBeGreaterThan(0);

      const realApp = await createApp(
        testConfig({
          APP_ENV: "production",
          LLM_PROVIDER: "openrouter",
          EMBEDDINGS_PROVIDER: "local",
        }),
      );
      apps.push(realApp);
      await realApp.init();
      const defaultReal = realApp.get<LlmProvider>(LLM_PROVIDER);
      expect(defaultReal).toBeInstanceOf(OpenRouterLlmProvider);
      const error = await caughtError(defaultReal.generate(request));
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).reason).toBe("http_error");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
