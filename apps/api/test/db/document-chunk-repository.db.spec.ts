import "reflect-metadata";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config/index.js";
import { LazyPrisma } from "../../src/database/index.js";
import { EMBEDDING_DIMENSION } from "../../src/embeddings/index.js";
import {
  DocumentChunkRepository,
  type PersistableChunk,
  type RetrievedChunk,
} from "../../src/retrieval/index.js";
import { BOUNDARY_INVALID_VECTOR_FIXTURES } from "../helpers/embedding-vector-fixtures.js";

interface ColumnRow {
  readonly name: string;
  readonly type: string;
  readonly notNull: boolean;
}

interface IndexRow {
  readonly name: string;
  readonly definition: string;
}

interface ChunkIdRow {
  readonly chunkId: string;
}

const ADVERSARIAL_SOURCE = `corpus/evil'; DROP TABLE "DocumentChunk";--.md`;
const ADVERSARIAL_CONTENT = `'); DELETE FROM "DocumentChunk"; --`;
const ADVERSARIAL_TOP_K = '\'; DROP TABLE "DocumentChunk";--';

function databaseEnvironment(): { DATABASE_URL: string; DIRECT_URL: string } {
  const databaseUrl = process.env.DATABASE_URL;
  const directUrl = process.env.DIRECT_URL;
  if (!databaseUrl || !directUrl) {
    throw new Error("DATABASE_URL and DIRECT_URL are required to run database tests");
  }
  return {
    DATABASE_URL: databaseUrl,
    DIRECT_URL: directUrl,
  };
}

function unitVector(axis: number, value = 1): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_item, index) =>
    index === axis ? value : 0,
  );
}

function obliqueVector(): readonly number[] {
  const vector = Array.from({ length: EMBEDDING_DIMENSION }, () => 0);
  vector[0] = 0.6;
  vector[1] = 0.8;
  return vector;
}

function constantVector(value: number): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, () => value);
}

function twoAxisVector(first: number, second: number): readonly number[] {
  const vector = Array.from({ length: EMBEDDING_DIMENSION }, () => 0);
  vector[0] = first;
  vector[1] = second;
  return vector;
}

function nearVector(index: number): readonly number[] {
  const vector = Array.from({ length: EMBEDDING_DIMENSION }, () => 0);
  vector[0] = 1;
  vector[1] = (index + 1) / 1_000_000;
  vector[2] = ((index * 37) % 1000) / 1_000_000;
  return vector;
}

function farVector(index: number): readonly number[] {
  const vector = Array.from({ length: EMBEDDING_DIMENSION }, () => 0);
  vector[20] = 1;
  vector[21] = (index + 1) / 1_000_000;
  vector[22] = ((index * 37) % 1000) / 1_000_000;
  return vector;
}

function largeChunkSet(
  source: string,
  prefix: string,
  count: number,
  vectorFor: (index: number) => readonly number[],
): readonly PersistableChunk[] {
  return Array.from({ length: count }, (_value, index) =>
    chunk({
      chunkId: `${prefix}-${String(index).padStart(5, "0")}`,
      source,
      heading: `Sección ${index}`,
      content: `Contenido sintético de la fuente ${prefix} número ${index} para citar.`,
      contentHash: `hash-${prefix}-${index}`,
      embedding: vectorFor(index),
    }),
  );
}

function chunk(
  overrides: Partial<PersistableChunk> & { readonly chunkId: string },
): PersistableChunk {
  return {
    source: "corpus/music-saas/reglas-de-negocio.md",
    heading: "Reglas > Regalías",
    content: "Contenido sintético de prueba para el repositorio de Chunks.",
    contentHash: "content-hash",
    embedding: unitVector(0),
    ...overrides,
  };
}

let prisma: LazyPrisma;
let repository: DocumentChunkRepository;

beforeAll(() => {
  const config = parseConfig({
    APP_ENV: "test",
    WEB_ORIGIN: "http://localhost:3000",
    ...databaseEnvironment(),
  });
  prisma = new LazyPrisma(config);
  repository = new DocumentChunkRepository(prisma);
});

beforeEach(async () => {
  await repository.deleteSourcesNotIn([]);
});

afterAll(async () => {
  await prisma.onModuleDestroy();
});

async function listChunkIds(): Promise<readonly string[]> {
  const rows = await prisma.getClient().$queryRaw<ChunkIdRow[]>`
    SELECT "chunkId" FROM "DocumentChunk" ORDER BY "chunkId" ASC
  `;
  return rows.map((row) => row.chunkId);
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

describe("DocumentChunk migration", () => {
  it("creates the embedding column as vector(384) NOT NULL and the required indexes", async () => {
    const columns = await prisma.getClient().$queryRaw<ColumnRow[]>`
      SELECT
        a.attname AS "name",
        format_type(a.atttypid, a.atttypmod) AS "type",
        a.attnotnull AS "notNull"
      FROM pg_attribute a
      WHERE a.attrelid = '"DocumentChunk"'::regclass
        AND a.attnum > 0
        AND NOT a.attisdropped
      ORDER BY a.attnum ASC
    `;

    expect(columns).toEqual([
      { name: "chunkId", type: "text", notNull: true },
      { name: "source", type: "text", notNull: true },
      { name: "heading", type: "text", notNull: true },
      { name: "content", type: "text", notNull: true },
      { name: "contentHash", type: "text", notNull: true },
      { name: "embedding", type: "vector(384)", notNull: true },
    ]);

    const indexes = await prisma.getClient().$queryRaw<IndexRow[]>`
      SELECT indexname AS "name", indexdef AS "definition"
      FROM pg_indexes
      WHERE schemaname = current_schema()
        AND tablename = 'DocumentChunk'
      ORDER BY indexname ASC
    `;

    expect(indexes.map((index) => index.name)).toEqual([
      "DocumentChunk_embedding_hnsw_cosine_idx",
      "DocumentChunk_pkey",
      "DocumentChunk_source_idx",
    ]);

    const hnsw = indexes.find((index) => index.name === "DocumentChunk_embedding_hnsw_cosine_idx");
    expect(hnsw?.definition).toContain("USING hnsw");
    expect(hnsw?.definition).toContain("embedding");
    expect(hnsw?.definition).toContain("vector_cosine_ops");

    const sourceIndex = indexes.find((index) => index.name === "DocumentChunk_source_idx");
    expect(sourceIndex?.definition).toMatch(/USING btree \("?source"?\)/);
  });
});

describe("DocumentChunkRepository.replaceSource", () => {
  it("atomically replaces all chunks of a source and returns the inserted count", async () => {
    const source = "corpus/music-saas/reglas-de-negocio.md";
    const inserted = await repository.replaceSource(source, [
      chunk({ chunkId: "old-a" }),
      chunk({ chunkId: "old-b", heading: "Reglas > Regalías > Cálculo" }),
    ]);
    expect(inserted).toBe(2);
    expect(await listChunkIds()).toEqual(["old-a", "old-b"]);

    const replaced = await repository.replaceSource(source, [
      chunk({ chunkId: "new-a", content: "Contenido reemplazado." }),
    ]);

    expect(replaced).toBe(1);
    expect(await listChunkIds()).toEqual(["new-a"]);
  });

  it("rolls back the delete when an insert fails inside the transaction", async () => {
    const source = "corpus/music-saas/flujos.md";
    await repository.replaceSource(source, [chunk({ chunkId: "keep-me", source })]);

    await expect(
      repository.replaceSource(source, [
        chunk({ chunkId: "duplicate", source }),
        chunk({ chunkId: "duplicate", source, content: "Segundo con el mismo id." }),
      ]),
    ).rejects.toThrow();

    expect(await listChunkIds()).toEqual(["keep-me"]);
  });

  it("does not modify existing chunks when a replacement contains an invalid vector", async () => {
    const source = "corpus/music-saas/arquitectura.md";
    await repository.replaceSource(source, [chunk({ chunkId: "existing", source })]);

    await expect(
      repository.replaceSource(source, [
        chunk({ chunkId: "would-delete", source }),
        chunk({ chunkId: "invalid", source, embedding: unitVector(0).slice(1) }),
      ]),
    ).rejects.toThrow("Invalid embedding vector");

    expect(await listChunkIds()).toEqual(["existing"]);
  });

  it("rejects zero-norm vectors without modifying the table", async () => {
    const source = "corpus/music-saas/reglas-de-negocio.md";
    await repository.replaceSource(source, [chunk({ chunkId: "existing", source })]);

    for (const embedding of [constantVector(0), constantVector(-0)]) {
      const error = await rejectedError(() =>
        repository.replaceSource(source, [chunk({ chunkId: "would-replace", source, embedding })]),
      );
      expectInvalidEmbeddingError(error);
      expect(await listChunkIds()).toEqual(["existing"]);
    }

    const otherSource = "corpus/music-saas/nueva.md";
    const error = await rejectedError(() =>
      repository.replaceSource(otherSource, [
        chunk({ chunkId: "would-insert", source: otherSource, embedding: constantVector(0) }),
      ]),
    );
    expectInvalidEmbeddingError(error);
    expect(await listChunkIds()).toEqual(["existing"]);
  });

  it("serializes concurrent replacements of the same source without duplicate key failures", async () => {
    const source = "corpus/music-saas/concurrent.md";
    const chunks = Array.from({ length: 40 }, (_value, index) =>
      chunk({
        chunkId: `concurrent-${String(index).padStart(2, "0")}`,
        source,
        content: `Contenido concurrente ${index}.`,
      }),
    );

    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => repository.replaceSource(source, chunks)),
    );

    for (const result of results) {
      expect(result.status).toBe("fulfilled");
      if (result.status === "fulfilled") {
        expect(result.value).toBe(chunks.length);
      }
    }
    expect(await listChunkIds()).toEqual(chunks.map((entry) => entry.chunkId).sort());
  });

  it.each([5461, 5462])(
    "replaces a source with %i chunks in bounded insert batches",
    async (count) => {
      const source = `corpus/music-saas/bulk-${count}.md`;
      const prefix = `bulk${count}`;
      const chunks = largeChunkSet(source, prefix, count, nearVector);

      const inserted = await repository.replaceSource(source, chunks);

      expect(inserted).toBe(count);
      const ids = await listChunkIds();
      expect(ids).toHaveLength(count);
      expect(ids).toContain(`${prefix}-00000`);
      expect(ids).toContain(`${prefix}-${String(count - 1).padStart(5, "0")}`);
    },
    120_000,
  );

  it("allows replacing a source with an empty list", async () => {
    const source = "corpus/music-saas/empty.md";
    await repository.replaceSource(source, [chunk({ chunkId: "remove-me", source })]);

    expect(await repository.replaceSource(source, [])).toBe(0);
    expect(await listChunkIds()).toEqual([]);
  });
});

describe("DocumentChunkRepository vector boundary and cosine arithmetic", () => {
  it.each(BOUNDARY_INVALID_VECTOR_FIXTURES)(
    "rejects R4-1 boundary vector $name without modifying the table",
    async ({ vector }) => {
      const source = "corpus/music-saas/boundary.md";
      await repository.replaceSource(source, [chunk({ chunkId: "existing", source })]);
      const embedding = vector();

      const replaceError = await rejectedError(() =>
        repository.replaceSource(source, [chunk({ chunkId: "would-replace", source, embedding })]),
      );
      expectInvalidEmbeddingError(replaceError);
      const searchError = await rejectedError(() => repository.searchByEmbedding(embedding, 5));
      expectInvalidEmbeddingError(searchError);
      expect(await listChunkIds()).toEqual(["existing"]);
    },
  );

  it("returns finite non-null SQL cosine distances for accepted representative vectors and pairs", async () => {
    interface DistanceRow {
      readonly chunkId: string;
      readonly distance: number | null;
      readonly distanceText: string | null;
    }

    const representatives = acceptedRepresentativeVectors();
    await repository.replaceSource(
      "corpus/music-saas/cosine-representatives.md",
      representatives.map((entry) =>
        chunk({
          chunkId: `rep-${entry.name}`,
          source: "corpus/music-saas/cosine-representatives.md",
          heading: entry.name,
          embedding: entry.vector,
        }),
      ),
    );

    for (const query of representatives) {
      const literal = vectorLiteral(query.vector);
      const rows = await prisma.getClient().$queryRaw<DistanceRow[]>`
        SELECT
          "chunkId",
          ("embedding" <=> ${literal}::vector)::float8 AS "distance",
          (("embedding" <=> ${literal}::vector)::float8)::text AS "distanceText"
        FROM "DocumentChunk"
        WHERE "source" = ${"corpus/music-saas/cosine-representatives.md"}
        ORDER BY "chunkId" ASC
      `;
      expect(rows).toHaveLength(representatives.length);
      for (const row of rows) {
        expect(row.distanceText).not.toBeNull();
        expect(row.distanceText).not.toBe("NaN");
        expect(row.distanceText).not.toBe("Infinity");
        expect(typeof row.distance).toBe("number");
        expect(Number.isFinite(row.distance)).toBe(true);
      }
    }
  });

  it("serializes Math.fround components so pgvector stores the validated float32 vector", async () => {
    const embedding = Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) =>
      index === 0 ? 1.0000000596046448 : 0,
    );
    const source = "corpus/music-saas/fround.md";
    await repository.replaceSource(source, [chunk({ chunkId: "fround", source, embedding })]);
    const expectedText = `[1${",0".repeat(EMBEDDING_DIMENSION - 1)}]`;
    const doubleRoundedText = `[1.0000001${",0".repeat(EMBEDDING_DIMENSION - 1)}]`;
    const rows = await prisma.getClient().$queryRaw<
      Array<{
        readonly equalsExpected: boolean;
        readonly equalsDoubleRounded: boolean;
        readonly storedText: string;
      }>
    >`
      SELECT
        "embedding" = ${expectedText}::vector AS "equalsExpected",
        "embedding" = ${doubleRoundedText}::vector AS "equalsDoubleRounded",
        "embedding"::text AS "storedText"
      FROM "DocumentChunk"
      WHERE "chunkId" = ${"fround"}
    `;

    expect(rows).toHaveLength(1);
    expect(rows[0]?.equalsExpected).toBe(true);
    expect(rows[0]?.equalsDoubleRounded).toBe(false);
    expect(rows[0]?.storedText).toBe(expectedText);
  });
});

function denseVector(count: number): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) => (index < count ? 1 : 0));
}

function singleValueVector(value: number): readonly number[] {
  const vector = Array.from({ length: EMBEDDING_DIMENSION }, () => 0);
  vector[0] = value;
  return vector;
}

function pairValueVector(first: number, second: number): readonly number[] {
  const vector = Array.from({ length: EMBEDDING_DIMENSION }, () => 0);
  vector[0] = first;
  vector[1] = second;
  return vector;
}

function graniteLikeVector(): readonly number[] {
  const raw = Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) =>
    Math.sin((index + 1) * 0.37),
  );
  const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0));
  return raw.map((value) => value / norm);
}

function acceptedRepresentativeVectors(): readonly {
  readonly name: string;
  readonly vector: readonly number[];
}[] {
  return [
    { name: "unit", vector: unitVector(0) },
    { name: "granite-like", vector: graniteLikeVector() },
    { name: "dense-6", vector: denseVector(6) },
    { name: "dense-8", vector: denseVector(8) },
    { name: "dense-20", vector: denseVector(20) },
    { name: "single-1e-5", vector: singleValueVector(1e-5) },
    { name: "single-1e8", vector: singleValueVector(1e8) },
    { name: "pair-1e-5", vector: pairValueVector(1e-5, 1e-5) },
    { name: "pair-1e8", vector: pairValueVector(1e8, 1e8) },
    { name: "pair-1e8-mixed", vector: pairValueVector(1e8, -1e8) },
    { name: "pair-min-max", vector: pairValueVector(1e-5, 1e8) },
  ];
}

function vectorLiteral(vector: readonly number[]): string {
  return `[${vector.map((value) => String(Math.fround(value))).join(",")}]`;
}

describe("DocumentChunkRepository.replaceCorpus", () => {
  it("removes rows for an empty final source group and prunes stale sources", async () => {
    await repository.replaceSource("corpus/empty.md", [
      chunk({ chunkId: "empty-old", source: "corpus/empty.md" }),
    ]);
    await repository.replaceSource("corpus/stale.md", [
      chunk({ chunkId: "stale-old", source: "corpus/stale.md" }),
    ]);
    await repository.replaceSource("corpus/kept.md", [
      chunk({ chunkId: "kept-old", source: "corpus/kept.md" }),
    ]);

    const inserted = await repository.replaceCorpus([
      { source: "corpus/empty.md", chunks: [] },
      {
        source: "corpus/kept.md",
        chunks: [chunk({ chunkId: "kept-new", source: "corpus/kept.md" })],
      },
    ]);

    expect(inserted).toBe(1);
    expect(await listChunkIds()).toEqual(["kept-new"]);
  });
});

describe("DocumentChunkRepository.deleteSourcesNotIn", () => {
  it("deletes only chunks whose source is absent from the retained list", async () => {
    await repository.replaceSource("corpus/a.md", [
      chunk({ chunkId: "a-1", source: "corpus/a.md" }),
    ]);
    await repository.replaceSource("corpus/b.md", [
      chunk({ chunkId: "b-1", source: "corpus/b.md" }),
    ]);
    await repository.replaceSource("corpus/c.md", [
      chunk({ chunkId: "c-1", source: "corpus/c.md" }),
    ]);

    expect(await repository.deleteSourcesNotIn(["corpus/a.md", "corpus/c.md"])).toBe(1);
    expect(await listChunkIds()).toEqual(["a-1", "c-1"]);

    expect(await repository.deleteSourcesNotIn(["corpus/a.md", "corpus/c.md"])).toBe(0);
    expect(await listChunkIds()).toEqual(["a-1", "c-1"]);
  });

  it("deletes every chunk when the retained source list is empty", async () => {
    await repository.replaceSource("corpus/a.md", [
      chunk({ chunkId: "a-1", source: "corpus/a.md" }),
    ]);
    await repository.replaceSource("corpus/b.md", [
      chunk({ chunkId: "b-1", source: "corpus/b.md" }),
      chunk({ chunkId: "b-2", source: "corpus/b.md" }),
    ]);

    expect(await repository.deleteSourcesNotIn([])).toBe(3);
    expect(await listChunkIds()).toEqual([]);
  });

  it("deletes absent sources with 32768 retained sources without exceeding bind limits", async () => {
    await repository.replaceSource("corpus/keep.md", [
      chunk({ chunkId: "keep", source: "corpus/keep.md" }),
    ]);
    await repository.replaceSource("corpus/remove.md", [
      chunk({ chunkId: "remove", source: "corpus/remove.md" }),
    ]);
    const retained = [
      "corpus/keep.md",
      ...Array.from({ length: 32_767 }, (_value, index) => `corpus/retained-${index}.md`),
    ];

    expect(retained).toHaveLength(32_768);
    expect(await repository.deleteSourcesNotIn(retained)).toBe(1);
    expect(await listChunkIds()).toEqual(["keep"]);
  }, 60_000);
});

async function seedOrderedVectors(): Promise<void> {
  await repository.replaceSource("corpus/vectors.md", [
    chunk({
      chunkId: "same",
      source: "corpus/vectors.md",
      heading: "Same",
      content: "Mismo vector",
      embedding: unitVector(0),
    }),
    chunk({
      chunkId: "oblique",
      source: "corpus/vectors.md",
      heading: "Oblique",
      content: "Vector oblicuo",
      embedding: obliqueVector(),
    }),
    chunk({
      chunkId: "orthogonal",
      source: "corpus/vectors.md",
      heading: "Orthogonal",
      content: "Vector ortogonal",
      embedding: unitVector(1),
    }),
    chunk({
      chunkId: "opposite",
      source: "corpus/vectors.md",
      heading: "Opposite",
      content: "Vector opuesto",
      embedding: unitVector(0, -1),
    }),
  ]);
}

describe("DocumentChunkRepository.searchByEmbedding", () => {
  it("orders results by ascending cosine distance, respects TOP_K and returns typed columns", async () => {
    await seedOrderedVectors();
    const results: readonly RetrievedChunk[] = await repository.searchByEmbedding(unitVector(0), 3);
    const topKOne = await repository.searchByEmbedding(unitVector(0), 1);

    expect(results.map((result) => result.chunkId)).toEqual(["same", "oblique", "orthogonal"]);
    expect(topKOne.map((result) => result.chunkId)).toEqual(["same"]);

    expect(results[0]).toEqual({
      chunkId: "same",
      source: "corpus/vectors.md",
      heading: "Same",
      content: "Mismo vector",
      distance: 0,
    });
    expect(results[1]?.distance).toBeCloseTo(0.4, 6);
    expect(results[2]?.distance).toBeCloseTo(1, 6);
    expect(Object.keys(results[0] ?? {}).sort()).toEqual([
      "chunkId",
      "content",
      "distance",
      "heading",
      "source",
    ]);
  });

  it("breaks cosine distance ties by ascending chunkId regardless of insertion order", async () => {
    await repository.replaceSource("corpus/ties.md", [
      chunk({ chunkId: "tie-c", source: "corpus/ties.md", embedding: unitVector(0) }),
      chunk({ chunkId: "tie-a", source: "corpus/ties.md", embedding: unitVector(0) }),
      chunk({ chunkId: "tie-b", source: "corpus/ties.md", embedding: unitVector(0) }),
    ]);

    const results = await repository.searchByEmbedding(unitVector(0), 3);

    expect(results.map((result) => result.chunkId)).toEqual(["tie-a", "tie-b", "tie-c"]);
    expect(results.map((result) => result.distance)).toEqual([0, 0, 0]);
  });

  it("orders non-normalized vectors by cosine distance independent of magnitude", async () => {
    await repository.replaceSource("corpus/scales.md", [
      chunk({
        chunkId: "opposite-small",
        source: "corpus/scales.md",
        embedding: twoAxisVector(-0.25, 0),
      }),
      chunk({
        chunkId: "oblique",
        source: "corpus/scales.md",
        embedding: twoAxisVector(6, 8),
      }),
      chunk({
        chunkId: "orthogonal-huge",
        source: "corpus/scales.md",
        embedding: twoAxisVector(0, 20),
      }),
      chunk({
        chunkId: "short-same",
        source: "corpus/scales.md",
        embedding: twoAxisVector(0.5, 0),
      }),
    ]);

    const results = await repository.searchByEmbedding(twoAxisVector(2, 0), 4);

    expect(results.map((result) => result.chunkId)).toEqual([
      "short-same",
      "oblique",
      "orthogonal-huge",
      "opposite-small",
    ]);
    expect(results[0]?.distance).toBeCloseTo(0, 6);
    expect(results[1]?.distance).toBeCloseTo(0.4, 6);
    expect(results[2]?.distance).toBeCloseTo(1, 6);
    expect(results[3]?.distance).toBeCloseTo(2, 6);
  });

  it("rejects zero-norm query vectors without modifying the table", async () => {
    await repository.replaceSource("corpus/keep.md", [
      chunk({ chunkId: "keep", source: "corpus/keep.md", embedding: unitVector(0) }),
    ]);
    const idsBefore = await listChunkIds();

    for (const embedding of [constantVector(0), constantVector(-0)]) {
      const error = await rejectedError(() => repository.searchByEmbedding(embedding, 5));
      expectInvalidEmbeddingError(error);
      expect(await listChunkIds()).toEqual(idsBefore);
    }

    const results = await repository.searchByEmbedding(unitVector(0), 5);
    expect(results.map((result) => result.chunkId)).toEqual(["keep"]);
  });

  it("returns an empty list when the table has no chunks", async () => {
    await repository.deleteSourcesNotIn([]);

    expect(await repository.searchByEmbedding(unitVector(0), 5)).toEqual([]);
  });

  it("returns 50 requested chunks from 2000 live rows when TOP_K exceeds the default HNSW ef_search", async () => {
    await prisma.getClient().$executeRaw`TRUNCATE TABLE "DocumentChunk"`;
    await repository.replaceSource(
      "corpus/music-saas/topk-near.md",
      largeChunkSet("corpus/music-saas/topk-near.md", "near", 1000, nearVector),
    );
    await repository.replaceSource(
      "corpus/music-saas/topk-far.md",
      largeChunkSet("corpus/music-saas/topk-far.md", "far", 1000, farVector),
    );

    const results = await repository.searchByEmbedding(nearVector(0), 50);

    expect(results).toHaveLength(50);
    expect(new Set(results.map((result) => result.chunkId)).size).toBe(50);
    expect(results[0]?.chunkId).toBe("near-00000");
    expect(results[0]?.distance).toBe(0);
    expect(results.every((result) => result.chunkId.startsWith("near-"))).toBe(true);
    expect(results.map((result) => result.distance)).toEqual(
      [...results.map((result) => result.distance)].sort((left, right) => left - right),
    );
  }, 60_000);

  it("returns 5 of 2000 live chunks after replaceSource churn leaves HNSW dead tuples", async () => {
    await prisma.getClient().$executeRaw`TRUNCATE TABLE "DocumentChunk"`;
    const source = "corpus/music-saas/hnsw-churn.md";
    await repository.replaceSource(source, largeChunkSet(source, "near", 2000, nearVector));
    const before = await repository.searchByEmbedding(nearVector(0), 5);
    expect(before).toHaveLength(5);

    await repository.replaceSource(source, largeChunkSet(source, "far", 2000, farVector));
    const liveRows = await prisma.getClient().$queryRaw<Array<{ readonly count: number }>>`
      SELECT count(*)::int AS "count" FROM "DocumentChunk"
    `;
    expect(liveRows).toEqual([{ count: 2000 }]);

    const results = await repository.searchByEmbedding(nearVector(0), 5);
    expect(results).toHaveLength(5);
    expect(new Set(results.map((result) => result.chunkId)).size).toBe(5);
    expect(results.every((result) => result.chunkId.startsWith("far-"))).toBe(true);
    expect(results.map((result) => result.distance)).toEqual(
      [...results.map((result) => result.distance)].sort((left, right) => left - right),
    );
    expect(await repository.searchByEmbedding(nearVector(0), 5)).toEqual(results);
  }, 60_000);

  it("keeps the table and query intact when adversarial values are used as parameters", async () => {
    const adversarialSource = ADVERSARIAL_SOURCE;
    const adversarialHeading = `'; DROP TABLE "DocumentChunk";--`;
    const keepChunk = chunk({
      chunkId: "keep",
      source: "corpus/keep.md",
      content: "Contenido legítimo que debe permanecer.",
      embedding: unitVector(0),
    });
    await repository.replaceSource(adversarialSource, [
      chunk({
        chunkId: "adversarial",
        source: adversarialSource,
        heading: adversarialHeading,
        content: ADVERSARIAL_CONTENT,
        embedding: unitVector(2),
      }),
    ]);
    await repository.replaceSource("corpus/keep.md", [keepChunk]);
    const idsBefore = await listChunkIds();

    await expect(
      repository.searchByEmbedding([ADVERSARIAL_CONTENT] as unknown as readonly number[], 5),
    ).rejects.toThrow("Invalid embedding vector");
    await expect(
      repository.searchByEmbedding(unitVector(0), ADVERSARIAL_TOP_K as unknown as number),
    ).rejects.toThrow("Invalid top K");

    const results = await repository.searchByEmbedding(unitVector(0), 5);
    expect(results.map((result) => result.chunkId)).toEqual(["keep", "adversarial"]);
    expect(results[1]).toEqual({
      chunkId: "adversarial",
      source: adversarialSource,
      heading: adversarialHeading,
      content: ADVERSARIAL_CONTENT,
      distance: 1,
    });
    expect(await listChunkIds()).toEqual(idsBefore);

    expect(await repository.deleteSourcesNotIn(["corpus/keep.md"])).toBe(1);
    expect(await listChunkIds()).toEqual(["keep"]);
    const stored = await prisma.getClient().$queryRaw<Array<{ content: string; source: string }>>`
      SELECT "content", "source" FROM "DocumentChunk" WHERE "source" = ${"corpus/keep.md"}
    `;
    expect(stored).toEqual([{ content: keepChunk.content, source: "corpus/keep.md" }]);
  });
});
