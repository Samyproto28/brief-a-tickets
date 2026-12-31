import { EMBEDDING_DIMENSION, type PersistableChunk } from "@brief-a-tickets/api/eval";
import { describe, expect, it } from "vitest";
import { InMemoryChunkRepository } from "../../src/runner/in-memory-repository.js";

function makeVector(entries: Readonly<Record<number, number>>): readonly number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSION).fill(0);
  for (const [indexText, value] of Object.entries(entries)) {
    vector[Number(indexText)] = value;
  }
  return vector;
}

function makeChunk(
  chunkId: string,
  embedding: readonly number[],
  overrides: Partial<PersistableChunk> = {},
): PersistableChunk {
  return {
    chunkId,
    source: "fixture/doc.md",
    heading: `Heading ${chunkId}`,
    content: `Content ${chunkId}`,
    contentHash: `hash-${chunkId}`,
    embedding,
    ...overrides,
  };
}

describe("InMemoryChunkRepository search", () => {
  it("returns deterministic cosine distances ordered by distance then chunkId", async () => {
    const repository = new InMemoryChunkRepository();
    const e0 = makeVector({ 0: 1 });
    const e1 = makeVector({ 1: 1 });
    const negativeE0 = makeVector({ 0: -1 });

    await repository.replaceCorpus([
      {
        source: "fixture/doc.md",
        chunks: [
          makeChunk("chunk-b", e0),
          makeChunk("chunk-a", e0),
          makeChunk("chunk-c", e1),
          makeChunk("chunk-d", negativeE0),
        ],
      },
    ]);

    const results = await repository.searchByEmbedding(e0, 10);

    expect(results.map((item) => item.chunkId)).toEqual([
      "chunk-a",
      "chunk-b",
      "chunk-c",
      "chunk-d",
    ]);
    expect(results.map((item) => item.distance)).toEqual([0, 0, 1, 2]);
    expect(results[0]).toEqual({
      chunkId: "chunk-a",
      source: "fixture/doc.md",
      heading: "Heading chunk-a",
      content: "Content chunk-a",
      distance: 0,
    });
  });

  it("applies topK after deterministic ordering", async () => {
    const repository = new InMemoryChunkRepository();
    const e0 = makeVector({ 0: 1 });
    const e1 = makeVector({ 1: 1 });
    await repository.replaceCorpus([
      {
        source: "fixture/doc.md",
        chunks: [makeChunk("chunk-c", e1), makeChunk("chunk-b", e0), makeChunk("chunk-a", e0)],
      },
    ]);

    const results = await repository.searchByEmbedding(e0, 2);

    expect(results.map((item) => item.chunkId)).toEqual(["chunk-a", "chunk-b"]);
  });

  it("handles zero norms safely with deterministic distance one", async () => {
    const repository = new InMemoryChunkRepository();
    const zero = makeVector({});
    const e0 = makeVector({ 0: 1 });
    const negativeE0 = makeVector({ 0: -1 });
    await repository.replaceCorpus([
      {
        source: "fixture/doc.md",
        chunks: [
          makeChunk("chunk-zero", zero),
          makeChunk("chunk-negative", negativeE0),
          makeChunk("chunk-positive", e0),
        ],
      },
    ]);

    const zeroQuery = await repository.searchByEmbedding(zero, 10);
    expect(zeroQuery.map((item) => item.chunkId)).toEqual([
      "chunk-negative",
      "chunk-positive",
      "chunk-zero",
    ]);
    expect(zeroQuery.map((item) => item.distance)).toEqual([1, 1, 1]);

    const query = await repository.searchByEmbedding(e0, 10);
    expect(query.map((item) => item.chunkId)).toEqual([
      "chunk-positive",
      "chunk-zero",
      "chunk-negative",
    ]);
    expect(query.map((item) => item.distance)).toEqual([0, 1, 2]);
  });

  it("rounds vectors to float32 before computing cosine distance", async () => {
    const repository = new InMemoryChunkRepository();
    const chunkVector = makeVector({ 0: 0.1, 1: 0.2 });
    const queryVector = makeVector({ 0: 0.3, 1: 0.4 });
    await repository.replaceCorpus([
      { source: "fixture/doc.md", chunks: [makeChunk("chunk-a", chunkVector)] },
    ]);

    const results = await repository.searchByEmbedding(queryVector, 1);
    const chunkRounded = chunkVector.map((value) => Math.fround(value));
    const queryRounded = queryVector.map((value) => Math.fround(value));
    const dot = chunkRounded.reduce(
      (sum, value, index) => sum + value * (queryRounded[index] ?? 0),
      0,
    );
    const chunkNorm = Math.sqrt(chunkRounded.reduce((sum, value) => sum + value * value, 0));
    const queryNorm = Math.sqrt(queryRounded.reduce((sum, value) => sum + value * value, 0));
    const expectedCosine = Math.min(1, Math.max(-1, dot / (chunkNorm * queryNorm)));

    expect(results[0]?.distance).toBe(1 - expectedCosine);
  });

  it("rejects invalid topK and invalid query vectors", async () => {
    const repository = new InMemoryChunkRepository();
    const valid = makeVector({ 0: 1 });

    for (const topK of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(repository.searchByEmbedding(valid, topK)).rejects.toThrow("Invalid top K");
    }

    const invalidVectors: readonly unknown[] = [
      [1, 2, 3],
      new Array<number>(EMBEDDING_DIMENSION),
      makeVector({ 0: Number.NaN }),
      makeVector({ 0: Number.POSITIVE_INFINITY }),
      makeVector({ 0: 1e40 }),
      "not-a-vector",
    ];
    for (const vector of invalidVectors) {
      await expect(repository.searchByEmbedding(vector as readonly number[], 1)).rejects.toThrow(
        "Invalid embedding vector",
      );
    }
  });
});

describe("InMemoryChunkRepository replacement", () => {
  it("replaces the whole corpus idempotently, with last duplicate source winning", async () => {
    const repository = new InMemoryChunkRepository();
    const e0 = makeVector({ 0: 1 });
    const e1 = makeVector({ 1: 1 });

    const first = await repository.replaceCorpus([
      {
        source: "source-a",
        chunks: [makeChunk("a1", e0), makeChunk("a2", e0)],
      },
      { source: "source-b", chunks: [makeChunk("b1", e1)] },
    ]);
    expect(first).toBe(3);

    const second = await repository.replaceCorpus([
      { source: "source-a", chunks: [makeChunk("a3", e0)] },
      { source: "source-b", chunks: [] },
      { source: "source-c", chunks: [makeChunk("c1", e1)] },
    ]);
    expect(second).toBe(2);

    const repeated = await repository.replaceCorpus([
      { source: "source-a", chunks: [makeChunk("a3", e0)] },
      { source: "source-b", chunks: [] },
      { source: "source-c", chunks: [makeChunk("c1", e1)] },
    ]);
    expect(repeated).toBe(2);

    const all = await repository.searchByEmbedding(e0, 10);
    expect(all.map((item) => item.chunkId)).toEqual(["a3", "c1"]);

    const duplicateSource = await repository.replaceCorpus([
      { source: "source-a", chunks: [makeChunk("old", e0)] },
      { source: "source-a", chunks: [makeChunk("new", e1)] },
    ]);
    expect(duplicateSource).toBe(1);
    expect((await repository.searchByEmbedding(e0, 10)).map((item) => item.chunkId)).toEqual([
      "new",
    ]);
  });

  it("replaces a single source without touching other sources", async () => {
    const repository = new InMemoryChunkRepository();
    const e0 = makeVector({ 0: 1 });
    await repository.replaceCorpus([
      { source: "source-a", chunks: [makeChunk("a1", e0)] },
      { source: "source-b", chunks: [makeChunk("b1", e0)] },
    ]);

    const replaced = await repository.replaceSource("source-a", [makeChunk("a2", e0)]);

    expect(replaced).toBe(1);
    expect((await repository.searchByEmbedding(e0, 10)).map((item) => item.chunkId)).toEqual([
      "a2",
      "b1",
    ]);
  });

  it("rejects duplicate chunk ids and invalid embeddings without mutating state", async () => {
    const repository = new InMemoryChunkRepository();
    const e0 = makeVector({ 0: 1 });
    await repository.replaceCorpus([{ source: "source-a", chunks: [makeChunk("chunk-a", e0)] }]);

    await expect(
      repository.replaceSource("source-b", [makeChunk("chunk-a", e0), makeChunk("chunk-b", e0)]),
    ).rejects.toThrow("Duplicate chunk id");
    await expect(
      repository.replaceCorpus([{ source: "source-a", chunks: [makeChunk("chunk-x", [1, 2, 3])] }]),
    ).rejects.toThrow("Invalid embedding vector");

    const remaining = await repository.searchByEmbedding(e0, 10);
    expect(remaining.map((item) => item.chunkId)).toEqual(["chunk-a"]);
  });
});
