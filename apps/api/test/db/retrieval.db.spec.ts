import "reflect-metadata";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config/index.js";
import { LazyPrisma } from "../../src/database/index.js";
import { FakeEmbeddingsProvider } from "../../src/embeddings/index.js";
import { IngestionService, defaultCorpusSourceDir } from "../../src/ingestion/index.js";
import { DocumentChunkRepository, RetrievalService } from "../../src/retrieval/index.js";

interface StoredRow {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
}

const CONFIGURED_TOP_K = "3";
const NORMAL_QUERY = "liquidación de regalías de un lanzamiento musical";
const ADVERSARIAL_QUERY = `'; DROP TABLE "DocumentChunk";--`;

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

let prisma: LazyPrisma;
let repository: DocumentChunkRepository;
let ingestionService: IngestionService;
let retrievalService: RetrievalService;
let configuredTopK: number;

beforeAll(() => {
  const config = parseConfig({
    APP_ENV: "test",
    LLM_PROVIDER: "fake",
    EMBEDDINGS_PROVIDER: "fake",
    WEB_ORIGIN: "http://localhost:3000",
    TOP_K: CONFIGURED_TOP_K,
    ...databaseEnvironment(),
  });
  configuredTopK = config.retrieval.topK;
  prisma = new LazyPrisma(config);
  repository = new DocumentChunkRepository(prisma);
  const embeddings = new FakeEmbeddingsProvider();
  ingestionService = new IngestionService(embeddings, repository, config.ingestion);
  retrievalService = new RetrievalService(embeddings, repository, configuredTopK);
});

async function resetChunks(): Promise<void> {
  await prisma.getClient().$executeRaw`TRUNCATE TABLE "DocumentChunk"`;
}

beforeEach(async () => {
  await resetChunks();
});

afterEach(async () => {
  await resetChunks();
});

afterAll(async () => {
  await resetChunks();
  await prisma.onModuleDestroy();
});

async function snapshotChunks(): Promise<readonly StoredRow[]> {
  return prisma.getClient().$queryRaw<StoredRow[]>`
    SELECT "chunkId", "source", "heading", "content", "contentHash"
    FROM "DocumentChunk"
    ORDER BY "chunkId" ASC
  `;
}

describe("RetrievalService cosine retrieval", () => {
  it("seeds the real Corpus and returns configured TOP_K chunks in ascending cosine distance order with observable fields", async () => {
    const summary = await ingestionService.ingestCorpus(defaultCorpusSourceDir());

    expect(configuredTopK).toBe(3);
    expect(configuredTopK).not.toBe(5);
    expect(summary.documents).toBe(4);
    expect(summary.chunks).toBeGreaterThan(configuredTopK);

    const queryEmbedding = await new FakeEmbeddingsProvider().embedQuery(NORMAL_QUERY);
    const expected = await repository.searchByEmbedding(queryEmbedding, configuredTopK);

    const results = await retrievalService.retrieve(NORMAL_QUERY);

    expect(results).toHaveLength(configuredTopK);
    expect(results).toEqual(expected);
    expect(results.map((result) => result.distance)).toEqual(
      [...results.map((result) => result.distance)].sort((left, right) => left - right),
    );
    for (const result of results) {
      expect(Object.keys(result).sort()).toEqual([
        "chunkId",
        "content",
        "distance",
        "heading",
        "source",
      ]);
      expect(Number.isFinite(result.distance)).toBe(true);
      expect(result.distance).toBeGreaterThanOrEqual(0);
      expect(result.distance).toBeLessThanOrEqual(2);
    }

    const first = results[0];
    expect(first).toBeDefined();
    if (first === undefined) {
      throw new Error("Expected at least one retrieved chunk");
    }

    const stored = await prisma.getClient().$queryRaw<StoredRow[]>`
      SELECT "chunkId", "source", "heading", "content", "contentHash"
      FROM "DocumentChunk"
      WHERE "chunkId" = ${first.chunkId}
    `;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      chunkId: first.chunkId,
      source: first.source,
      heading: first.heading,
      content: first.content,
    });
  });

  it("returns an empty list without error when the table has no chunks", async () => {
    const rows = await snapshotChunks();
    expect(rows).toEqual([]);

    await expect(retrievalService.retrieve(NORMAL_QUERY)).resolves.toEqual([]);
  });

  it("keeps the table and data intact and allows later queries when the query text contains adversarial SQL", async () => {
    await ingestionService.ingestCorpus(defaultCorpusSourceDir());
    const rowsBefore = await snapshotChunks();
    const baseline = await retrievalService.retrieve(NORMAL_QUERY);
    expect(baseline).toHaveLength(configuredTopK);

    const adversarialResults = await retrievalService.retrieve(ADVERSARIAL_QUERY);

    expect(adversarialResults).toHaveLength(configuredTopK);
    expect(adversarialResults.map((result) => result.distance)).toEqual(
      [...adversarialResults.map((result) => result.distance)].sort((left, right) => left - right),
    );
    expect(await snapshotChunks()).toEqual(rowsBefore);

    const after = await retrievalService.retrieve(NORMAL_QUERY);
    expect(after).toEqual(baseline);
    expect(await snapshotChunks()).toEqual(rowsBefore);
  });
});
