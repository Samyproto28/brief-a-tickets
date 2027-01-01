import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeEmbeddingsProvider } from "../../src/embeddings/index.js";
import { chunkDocument } from "../../src/ingestion/index.js";
import {
  createEvaluationRepository,
  type EvaluationRepositoryHandle,
  type PersistableChunk,
} from "../../src/eval.js";

function databaseUrl(): string {
  const value = process.env.DATABASE_URL;
  if (!value) {
    throw new Error("DATABASE_URL is required to run database tests");
  }
  return value;
}

let handle: EvaluationRepositoryHandle;

beforeAll(() => {
  handle = createEvaluationRepository(databaseUrl());
});

beforeEach(async () => {
  await handle.repository.replaceCorpus([]);
});

afterAll(async () => {
  await handle.repository.replaceCorpus([]);
  await handle.close();
});

describe("createEvaluationRepository with PostgreSQL", () => {
  it("replaces and searches chunks through the ChunkRepository ports using the explicit URL", async () => {
    const embeddings = new FakeEmbeddingsProvider();
    const drafts = chunkDocument(
      {
        source: "corpus/evals/evaluation-repository-test.md",
        content:
          "# Reglas de evaluación\n\n## Redondeo\nLos importes se redondean half-up a dos decimales en cada línea.\n",
      },
      { chunkSize: 500, chunkOverlap: 75 },
    );
    const vectors = await embeddings.embedDocuments(drafts.map((draft) => draft.content));
    const chunks: readonly PersistableChunk[] = drafts.map((draft, index) => {
      const embedding = vectors[index];
      if (embedding === undefined) {
        throw new Error("Missing fake embedding");
      }
      return { ...draft, embedding };
    });

    const inserted = await handle.repository.replaceCorpus([
      { source: "corpus/evals/evaluation-repository-test.md", chunks },
    ]);

    expect(inserted).toBe(chunks.length);
    const queryVector = await embeddings.embedQuery(
      "Los importes se redondean half-up a dos decimales",
    );
    const results = await handle.repository.searchByEmbedding(queryVector, 5);

    expect(results.length).toBeGreaterThan(0);
    expect(results[0]?.source).toBe("corpus/evals/evaluation-repository-test.md");
    expect(results[0]?.content).toContain("half-up");
    expect(results[0]?.distance).toBeTypeOf("number");
  });
});
