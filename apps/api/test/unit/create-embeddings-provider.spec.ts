import { describe, expect, it, vi } from "vitest";
import { parseConfig, type AppConfig } from "../../src/config/index.js";
import {
  EMBEDDING_DIMENSION,
  FakeEmbeddingsProvider,
  LocalEmbeddingsProvider,
  ProviderError,
  createEmbeddingsProvider,
  type LocalEmbeddingModelLoader,
  type LocalModelRuntime,
} from "../../src/embeddings/index.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:1/brief_a_tickets";

function testConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    APP_ENV: "local",
    WEB_ORIGIN: "http://localhost:3000",
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DIRECT_URL: UNREACHABLE_DATABASE_URL,
    ...overrides,
  });
}

function unitVector(): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) => (index === 0 ? 1 : 0));
}

describe("createEmbeddingsProvider", () => {
  it("returns FakeEmbeddingsProvider for fake without touching an injected loader", async () => {
    const getRuntime = vi.fn(async (): Promise<LocalModelRuntime> => {
      throw new Error("loader should not be used for fake");
    });
    const provider = createEmbeddingsProvider(testConfig({ EMBEDDINGS_PROVIDER: "fake" }), {
      getRuntime,
    });

    expect(provider).toBeInstanceOf(FakeEmbeddingsProvider);
    expect(getRuntime).not.toHaveBeenCalled();

    const vector = await provider.embedQuery("consulta");
    expect(vector).toHaveLength(EMBEDDING_DIMENSION);
    expect(getRuntime).not.toHaveBeenCalled();
  });

  it("returns LocalEmbeddingsProvider for local and uses the injected loader only on first call", async () => {
    let loaderCalls = 0;
    const embed = vi.fn(async (texts: readonly string[]) => texts.map(() => unitVector()));
    const loader: LocalEmbeddingModelLoader = {
      getRuntime: async () => {
        loaderCalls += 1;
        return { embed };
      },
    };
    const provider = createEmbeddingsProvider(
      testConfig({ EMBEDDINGS_PROVIDER: "local", EMBEDDINGS_TIMEOUT_MS: "1234" }),
      loader,
    );

    expect(provider).toBeInstanceOf(LocalEmbeddingsProvider);
    expect(loaderCalls).toBe(0);

    const vector = await provider.embedQuery("consulta");
    expect(vector).toHaveLength(EMBEDDING_DIMENSION);
    expect(loaderCalls).toBe(1);
    expect(embed).toHaveBeenCalledWith(["consulta"]);
  });

  it("builds the default local provider lazily without touching the model cache", () => {
    const provider = createEmbeddingsProvider(testConfig({ EMBEDDINGS_PROVIDER: "local" }));
    expect(provider).toBeInstanceOf(LocalEmbeddingsProvider);
  });

  it("maps config.embeddings.timeoutMs to inference timeouts", async () => {
    const loader: LocalEmbeddingModelLoader = {
      getRuntime: async () => ({
        embed: () => new Promise<readonly (readonly number[])[]>(() => undefined),
      }),
    };
    const provider = createEmbeddingsProvider(
      testConfig({ EMBEDDINGS_PROVIDER: "local", EMBEDDINGS_TIMEOUT_MS: "10" }),
      loader,
    );

    await expect(provider.embedQuery("consulta")).rejects.toMatchObject({
      name: "ProviderError",
      reason: "timeout",
    });
  });

  it("propagates a typed ProviderError when the local loader fails without a fake fallback", async () => {
    let loaderCalls = 0;
    const loader: LocalEmbeddingModelLoader = {
      getRuntime: async () => {
        loaderCalls += 1;
        throw new Error("SENSITIVE_LOADER_DETAIL");
      },
    };
    const provider = createEmbeddingsProvider(testConfig({ EMBEDDINGS_PROVIDER: "local" }), loader);

    expect(provider).toBeInstanceOf(LocalEmbeddingsProvider);
    expect(loaderCalls).toBe(0);

    await expect(provider.embedQuery("consulta")).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ProviderError &&
        error.reason === "model_unavailable" &&
        error.message === "Provider error" &&
        !error.message.includes("SENSITIVE_LOADER_DETAIL"),
    );
    expect(loaderCalls).toBe(1);

    await expect(provider.embedDocuments(["documento"])).rejects.toMatchObject({
      name: "ProviderError",
      reason: "model_unavailable",
    });
    expect(loaderCalls).toBe(2);
  });
});
