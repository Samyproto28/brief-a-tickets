import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config/index.js";
import { LazyPrisma } from "../../src/database/index.js";
import { EMBEDDING_DIMENSION } from "../../src/embeddings/index.js";
import { DocumentChunkRepository, type PersistableChunk } from "../../src/retrieval/index.js";
import { BOUNDARY_INVALID_VECTOR_FIXTURES } from "../helpers/embedding-vector-fixtures.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://repository_unit:repository_unit@127.0.0.1:1/brief_a_tickets";

class RecordingLazyPrisma extends LazyPrisma {
  calls = 0;

  override getClient(): never {
    this.calls += 1;
    throw new Error("database should not be called");
  }
}

function createRepository(): {
  repository: DocumentChunkRepository;
  database: RecordingLazyPrisma;
} {
  const config = parseConfig({
    APP_ENV: "test",
    WEB_ORIGIN: "http://localhost:3000",
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DIRECT_URL: UNREACHABLE_DATABASE_URL,
  });
  const database = new RecordingLazyPrisma(config);
  return { repository: new DocumentChunkRepository(database), database };
}

const FLOAT32_MAX = 3.4028234663852886e38;

function unitVector(axis = 0, value = 1): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_item, index) =>
    index === axis ? value : 0,
  );
}

function graniteLikeVector(): readonly number[] {
  const raw = Array.from({ length: EMBEDDING_DIMENSION }, (_item, index) =>
    Math.sin((index + 1) * 0.37),
  );
  const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0));
  return raw.map((value) => value / norm);
}

function chunk(overrides: Partial<PersistableChunk> = {}): PersistableChunk {
  return {
    chunkId: "chunk-1",
    source: "corpus/music-saas/test.md",
    heading: "Heading",
    content: "Contenido de prueba",
    contentHash: "hash-1",
    embedding: unitVector(),
    ...overrides,
  };
}

describe("DocumentChunkRepository vector validation", () => {
  it("rejects vectors whose dimension is not 384 before touching the database", async () => {
    for (const embedding of [
      [],
      Array.from({ length: 383 }, () => 0),
      Array.from({ length: 385 }, () => 0),
    ]) {
      const { repository, database } = createRepository();

      await expect(repository.searchByEmbedding(embedding, 5)).rejects.toThrow(
        "Invalid embedding vector",
      );
      await expect(
        repository.replaceSource("corpus/music-saas/test.md", [chunk({ embedding })]),
      ).rejects.toThrow("Invalid embedding vector");
      expect(database.calls).toBe(0);
    }
  });

  it("rejects non-finite and non-numeric vector components before touching the database", async () => {
    const payload = '\'; DROP TABLE "DocumentChunk";--';
    const invalidVectors: readonly (readonly unknown[])[] = [
      fillVector(Number.NaN),
      fillVector(Number.POSITIVE_INFINITY),
      fillVector(Number.NEGATIVE_INFINITY),
      fillVector(payload),
      fillVector("1"),
      new Array<number>(EMBEDDING_DIMENSION),
    ];

    for (const rawVector of invalidVectors) {
      const embedding = rawVector as readonly number[];
      const { repository, database } = createRepository();

      await expect(repository.searchByEmbedding(embedding, 5)).rejects.toThrow(
        "Invalid embedding vector",
      );
      await expect(
        repository.replaceSource("corpus/music-saas/test.md", [chunk({ embedding })]),
      ).rejects.toThrow("Invalid embedding vector");
      expect(database.calls).toBe(0);

      try {
        await repository.searchByEmbedding(embedding, 5);
      } catch (error) {
        expect(error).toBeInstanceOf(RangeError);
        expect((error as RangeError).message).toBe("Invalid embedding vector");
        expect((error as RangeError).message).not.toContain(payload);
      }
    }
  });

  it("rejects zero-norm vectors including negative zero before touching the database", async () => {
    const zeroVectors: readonly (readonly number[])[] = [
      Array.from({ length: EMBEDDING_DIMENSION }, () => 0),
      Array.from({ length: EMBEDDING_DIMENSION }, () => -0),
      Array.from({ length: EMBEDDING_DIMENSION }, (_item, index) => (index % 2 === 0 ? 0 : -0)),
    ];

    for (const embedding of zeroVectors) {
      const search = createRepository();
      const searchError = await rejectedError(() =>
        search.repository.searchByEmbedding(embedding, 5),
      );
      expectInvalidEmbeddingError(searchError);
      expect(search.database.calls).toBe(0);

      const replace = createRepository();
      const replaceError = await rejectedError(() =>
        replace.repository.replaceSource("corpus/music-saas/test.md", [chunk({ embedding })]),
      );
      expectInvalidEmbeddingError(replaceError);
      expect(replace.database.calls).toBe(0);
    }
  });

  it("rejects non-float32-representable, underflowing and sparse vectors before touching the database", async () => {
    const sparse = new Array<number>(EMBEDDING_DIMENSION);
    sparse[0] = 1;
    const invalidVectors: readonly (readonly number[])[] = [
      fillNumbers(1e39),
      fillNumbers(1e308),
      fillNumbers(1e-50),
      fillNumbers(Number.MIN_VALUE),
      sparse,
    ];

    for (const embedding of invalidVectors) {
      const search = createRepository();
      const searchError = await rejectedError(() =>
        search.repository.searchByEmbedding(embedding, 5),
      );
      expectInvalidEmbeddingError(searchError);
      expect(search.database.calls).toBe(0);

      const replace = createRepository();
      const replaceError = await rejectedError(() =>
        replace.repository.replaceSource("corpus/music-saas/test.md", [chunk({ embedding })]),
      );
      expectInvalidEmbeddingError(replaceError);
      expect(replace.database.calls).toBe(0);
    }
  });

  it("rejects float32 cosine-degenerate norm vectors before touching the database", async () => {
    const invalidVectors: readonly (readonly number[])[] = [
      fillNumbers(1e-45),
      fillNumbers(1e-25),
      fillNumbers(1e20),
      fillNumbers(FLOAT32_MAX),
      unitVector(0, 1e-45),
      unitVector(0, 1e-25),
      unitVector(0, 1e20),
      unitVector(0, FLOAT32_MAX),
    ];

    for (const embedding of invalidVectors) {
      const search = createRepository();
      const searchError = await rejectedError(() =>
        search.repository.searchByEmbedding(embedding, 5),
      );
      expectInvalidEmbeddingError(searchError);
      expect(search.database.calls).toBe(0);

      const replace = createRepository();
      const replaceError = await rejectedError(() =>
        replace.repository.replaceSource("corpus/music-saas/test.md", [chunk({ embedding })]),
      );
      expectInvalidEmbeddingError(replaceError);
      expect(replace.database.calls).toBe(0);
    }
  });

  it.each(BOUNDARY_INVALID_VECTOR_FIXTURES)(
    "rejects R4-1 boundary vector $name before touching the database",
    async ({ vector }) => {
      const embedding = vector();
      const search = createRepository();
      const searchError = await rejectedError(() =>
        search.repository.searchByEmbedding(embedding, 5),
      );
      expectInvalidEmbeddingError(searchError);
      expect(search.database.calls).toBe(0);

      const replace = createRepository();
      const replaceError = await rejectedError(() =>
        replace.repository.replaceSource("corpus/music-saas/test.md", [chunk({ embedding })]),
      );
      expectInvalidEmbeddingError(replaceError);
      expect(replace.database.calls).toBe(0);
    },
  );

  it("validates every corpus group chunk before opening a transaction", async () => {
    const { repository, database } = createRepository();

    await expect(
      repository.replaceCorpus([
        { source: "corpus/music-saas/a.md", chunks: [chunk()] },
        {
          source: "corpus/music-saas/b.md",
          chunks: [chunk({ chunkId: "chunk-2", embedding: unitVector(0).slice(1) })],
        },
      ]),
    ).rejects.toThrow("Invalid embedding vector");
    expect(database.calls).toBe(0);
  });

  it("validates every chunk before opening a transaction", async () => {
    const { repository, database } = createRepository();

    await expect(
      repository.replaceSource("corpus/music-saas/test.md", [
        chunk(),
        chunk({ chunkId: "chunk-2", embedding: unitVector(0).slice(1) }),
      ]),
    ).rejects.toThrow("Invalid embedding vector");
    expect(database.calls).toBe(0);
  });

  it("rejects invalid TOP_K values before touching the database", async () => {
    for (const topK of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      const { repository, database } = createRepository();

      await expect(repository.searchByEmbedding(unitVector(), topK)).rejects.toThrow(
        "Invalid top K",
      );
      expect(database.calls).toBe(0);
    }

    const payload = '\'; DROP TABLE "DocumentChunk";--';
    const { repository, database } = createRepository();
    try {
      await repository.searchByEmbedding(unitVector(), payload as unknown as number);
      throw new Error("Expected searchByEmbedding to reject an adversarial TOP_K");
    } catch (error) {
      expect(error).toBeInstanceOf(RangeError);
      expect((error as RangeError).message).toBe("Invalid top K");
      expect((error as RangeError).message).not.toContain(payload);
    }
    expect(database.calls).toBe(0);
  });

  it("accepts valid vectors and TOP_K and delegates to the database", async () => {
    for (const embedding of [unitVector(), graniteLikeVector()]) {
      const { repository, database } = createRepository();

      await expect(repository.searchByEmbedding(embedding, 5)).rejects.toThrow(
        "database should not be called",
      );
      expect(database.calls).toBe(1);

      const replaceRepository = createRepository();
      await expect(
        replaceRepository.repository.replaceSource("corpus/music-saas/test.md", [
          chunk({ embedding }),
        ]),
      ).rejects.toThrow("database should not be called");
      expect(replaceRepository.database.calls).toBe(1);
    }
  });
});

function fillVector(value: unknown): readonly unknown[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, () => value);
}

function fillNumbers(value: number): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, () => value);
}

async function rejectedError(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the repository call to reject");
}

function expectInvalidEmbeddingError(error: unknown): void {
  expect(error).toBeInstanceOf(RangeError);
  expect((error as RangeError).message).toBe("Invalid embedding vector");
}
