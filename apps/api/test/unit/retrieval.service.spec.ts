import { describe, expect, it, vi } from "vitest";
import { parseConfig, type AppConfig } from "../../src/config/index.js";
import { LazyPrisma } from "../../src/database/index.js";
import {
  EMBEDDING_DIMENSION,
  ProviderError,
  type EmbeddingsProvider,
} from "../../src/embeddings/index.js";
import {
  DocumentChunkRepository,
  RetrievalService,
  type RetrievedChunk,
} from "../../src/retrieval/index.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://retrieval_unit:retrieval_unit@127.0.0.1:1/brief_a_tickets";
const QUERY_TEXT = "liquidación de regalías del lanzamiento";

function testConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    APP_ENV: "test",
    LLM_PROVIDER: "fake",
    EMBEDDINGS_PROVIDER: "fake",
    WEB_ORIGIN: "http://localhost:3000",
    TOP_K: "7",
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DIRECT_URL: UNREACHABLE_DATABASE_URL,
    ...overrides,
  });
}

function unitVector(axis = 0): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) => (index === axis ? 1 : 0));
}

class NoDatabaseLazyPrisma extends LazyPrisma {
  override getClient(): never {
    throw new Error("database should not be called");
  }
}

interface SearchCall {
  readonly embedding: readonly number[];
  readonly topK: number;
}

class RecordingRepository extends DocumentChunkRepository {
  readonly calls: SearchCall[] = [];
  result: readonly RetrievedChunk[] = [];

  constructor() {
    super(new NoDatabaseLazyPrisma(testConfig()));
  }

  override async searchByEmbedding(
    embedding: readonly number[],
    topK: number,
  ): Promise<readonly RetrievedChunk[]> {
    this.calls.push({ embedding, topK });
    return this.result;
  }
}

class RecordingEmbeddingsProvider implements EmbeddingsProvider {
  readonly queryCalls: string[] = [];
  embedDocumentsCalls = 0;
  vector: readonly number[] = unitVector();
  queryError: Error | undefined;

  async embedQuery(text: string): Promise<readonly number[]> {
    this.queryCalls.push(text);
    if (this.queryError !== undefined) {
      throw this.queryError;
    }
    return this.vector;
  }

  async embedDocuments(_texts: readonly string[]): Promise<readonly (readonly number[])[]> {
    this.embedDocumentsCalls += 1;
    throw new Error("embedDocuments should not be called");
  }
}

const REPOSITORY_RESULTS: readonly RetrievedChunk[] = [
  {
    chunkId: "chunk-b",
    source: "corpus/music-saas/arquitectura.md",
    heading: "Arquitectura > Catálogo",
    content: "Contenido sintético B.",
    distance: 0.125,
  },
  {
    chunkId: "chunk-a",
    source: "corpus/music-saas/reglas-de-negocio.md",
    heading: "Reglas > Regalías",
    content: "Contenido sintético A.",
    distance: 0.5,
  },
];

async function rejectedError(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected retrieve to reject");
}

describe("RetrievalService", () => {
  it("embeds the query once with the exact text, passes the embedding and configured TOP_K, and returns repository chunks in order", async () => {
    const config = testConfig({ TOP_K: "7" });
    const embeddings = new RecordingEmbeddingsProvider();
    embeddings.vector = unitVector(1);
    const repository = new RecordingRepository();
    repository.result = REPOSITORY_RESULTS;
    const service = new RetrievalService(embeddings, repository, config);

    const results = await service.retrieve(QUERY_TEXT);

    expect(config.retrieval.topK).toBe(7);
    expect(embeddings.queryCalls).toEqual([QUERY_TEXT]);
    expect(embeddings.embedDocumentsCalls).toBe(0);
    expect(repository.calls).toHaveLength(1);
    expect(repository.calls[0]?.topK).toBe(7);
    expect(repository.calls[0]?.embedding).toEqual(unitVector(1));
    expect(results).toEqual(REPOSITORY_RESULTS);
    expect(results.map((result) => result.chunkId)).toEqual(["chunk-b", "chunk-a"]);
    expect(results.map((result) => result.distance)).toEqual([0.125, 0.5]);
  });

  it("returns an empty list without error when the repository has no rows", async () => {
    const embeddings = new RecordingEmbeddingsProvider();
    const repository = new RecordingRepository();
    repository.result = [];
    const service = new RetrievalService(embeddings, repository, testConfig({ TOP_K: "4" }));

    await expect(service.retrieve(QUERY_TEXT)).resolves.toEqual([]);
    expect(embeddings.queryCalls).toEqual([QUERY_TEXT]);
    expect(embeddings.embedDocumentsCalls).toBe(0);
    expect(repository.calls).toHaveLength(1);
    expect(repository.calls[0]?.topK).toBe(4);
  });

  it("propagates ProviderError unchanged without leaking the query text, logging, touching the network, or calling the repository", async () => {
    const query = "SENTINEL_QUERY_liquidacion_de_regalias";
    const embeddings = new RecordingEmbeddingsProvider();
    const failure = new ProviderError("timeout");
    embeddings.queryError = failure;
    const repository = new RecordingRepository();
    const service = new RetrievalService(embeddings, repository, testConfig());
    const consoleSpies = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "info").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "debug").mockImplementation(() => undefined),
    ];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network should not be called");
    });

    try {
      const caught = await rejectedError(() => service.retrieve(query));
      expect(caught).toBe(failure);
      expect(caught).toBeInstanceOf(ProviderError);

      const error = caught as ProviderError;
      expect(error.name).toBe("ProviderError");
      expect(error.reason).toBe("timeout");
      expect(error.message).toBe("Provider error");
      expect(error.message).not.toContain(query);
      expect(String(error.stack ?? "")).not.toContain(query);

      expect(embeddings.queryCalls).toEqual([query]);
      expect(embeddings.embedDocumentsCalls).toBe(0);
      expect(repository.calls).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      for (const spy of consoleSpies) {
        expect(spy).not.toHaveBeenCalled();
      }
    } finally {
      for (const spy of consoleSpies) {
        spy.mockRestore();
      }
      fetchSpy.mockRestore();
    }
  });
});
