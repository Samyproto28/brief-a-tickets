import { describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIMENSION, FakeEmbeddingsProvider } from "../../src/embeddings/index.js";

function l2Norm(vector: readonly number[]): number {
  return Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
}

function expectValidVector(vector: readonly number[]): void {
  expect(EMBEDDING_DIMENSION).toBe(384);
  expect(vector).toHaveLength(EMBEDDING_DIMENSION);
  for (const value of vector) {
    expect(typeof value).toBe("number");
    expect(value).not.toBeNull();
    expect(Number.isFinite(value)).toBe(true);
  }
  expect(l2Norm(vector)).toBeCloseTo(1, 10);
}

describe("FakeEmbeddingsProvider", () => {
  it("returns L2-normalized 384-dimensional finite vectors for queries and documents", async () => {
    const provider = new FakeEmbeddingsProvider();

    const query = await provider.embedQuery("liquidación de regalías");
    expectValidVector(query);

    const documents = await provider.embedDocuments([
      "carga de lanzamientos",
      "catálogo de artistas",
    ]);
    expect(documents).toHaveLength(2);
    for (const document of documents) {
      expectValidVector(document);
    }
  });

  it("is deterministic across calls and provider instances", async () => {
    const first = new FakeEmbeddingsProvider();
    const second = new FakeEmbeddingsProvider();
    const text = "liquidación de regalías";

    const firstQuery = await first.embedQuery(text);
    expect(await first.embedQuery(text)).toEqual(firstQuery);
    expect(await second.embedQuery(text)).toEqual(firstQuery);

    const firstDocuments = await first.embedDocuments([text, "catálogo de artistas"]);
    const secondDocuments = await second.embedDocuments([text, "catálogo de artistas"]);
    expect(secondDocuments).toEqual(firstDocuments);
    expect(firstDocuments[0]).toEqual(firstQuery);
  });

  it("handles empty, whitespace-only, punctuation-only and repeated text", async () => {
    const provider = new FakeEmbeddingsProvider();

    for (const text of ["", "   ", "\n\t  ", "!!!...???", " ,,,; --- "]) {
      const query = await provider.embedQuery(text);
      expectValidVector(query);
      expect(await provider.embedDocuments([text])).toEqual([query]);
    }

    const repeatedTokens = await provider.embedQuery("regalías regalías regalías");
    expectValidVector(repeatedTokens);

    const repeatedDocuments = await provider.embedDocuments(["repetido", "repetido"]);
    expect(repeatedDocuments).toHaveLength(2);
    expectValidVector(repeatedDocuments[0] ?? []);
    expectValidVector(repeatedDocuments[1] ?? []);
    expect(repeatedDocuments[0]).toEqual(repeatedDocuments[1]);
  });

  it("returns an empty list for no documents", async () => {
    const provider = new FakeEmbeddingsProvider();
    expect(await provider.embedDocuments([])).toEqual([]);
  });

  it("returns different vectors for different inputs", async () => {
    const provider = new FakeEmbeddingsProvider();
    const first = await provider.embedQuery("liquidación de regalías");
    const second = await provider.embedQuery("carga de lanzamientos");
    expect(first).not.toEqual(second);
  });

  it("keeps concurrent calls independent without shared state or network access", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network should not be called");
    });
    try {
      const provider = new FakeEmbeddingsProvider();
      const inputA = "liquidación de regalías";
      const inputB = "catálogo de artistas";
      const expectedA = await provider.embedQuery(inputA);
      const expectedB = await provider.embedDocuments([inputB]);

      const [queryA, documentsB, batch] = await Promise.all([
        provider.embedQuery(inputA),
        provider.embedDocuments([inputB]),
        provider.embedDocuments([inputA, inputB]),
      ]);

      expect(queryA).toEqual(expectedA);
      expect(queryA).not.toBe(expectedA);
      expect(documentsB).toEqual(expectedB);
      expect(batch).toEqual([expectedA, expectedB[0]]);
      expect(batch[0]).not.toBe(expectedA);
      expect(batch[0]).not.toBe(batch[1]);
      expect(await provider.embedQuery(inputA)).toEqual(expectedA);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
