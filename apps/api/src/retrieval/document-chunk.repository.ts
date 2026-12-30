import { Prisma } from "@prisma/client";
import { LazyPrisma } from "../database/index.js";
import { EMBEDDING_DIMENSION } from "../embeddings/local-model-manifest.js";
import type { ChunkDraft } from "../ingestion/chunker.js";

export interface PersistableChunk extends ChunkDraft {
  readonly embedding: readonly number[];
}

export interface SourceChunkGroup {
  readonly source: string;
  readonly chunks: readonly PersistableChunk[];
}

export interface RetrievedChunk {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly distance: number;
}

const INVALID_EMBEDDING_ERROR = "Invalid embedding vector";
const INVALID_TOP_K_ERROR = "Invalid top K";
const CORPUS_REPLACEMENT_LOCK_KEY = "DocumentChunk:corpus-replacement";
const INSERT_BATCH_SIZE = 1000;
const TRANSACTION_MAX_WAIT_MS = 30_000;
const TRANSACTION_TIMEOUT_MS = 120_000;
const CORPUS_TRANSACTION_OPTIONS = {
  maxWait: TRANSACTION_MAX_WAIT_MS,
  timeout: TRANSACTION_TIMEOUT_MS,
} as const;

interface PreparedChunk {
  readonly chunkId: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
  readonly embedding: string;
}

interface PreparedGroup {
  readonly source: string;
  readonly chunks: readonly PreparedChunk[];
}

export class DocumentChunkRepository {
  constructor(private readonly database: LazyPrisma) {}

  async replaceSource(source: string, chunks: readonly PersistableChunk[]): Promise<number> {
    const prepared = chunks.map((chunk) => prepareChunk(chunk));

    return this.database.getClient().$transaction(async (transaction) => {
      await acquireCorpusReplacementLock(transaction);
      return replaceSourceInTransaction(transaction, source, prepared);
    }, CORPUS_TRANSACTION_OPTIONS);
  }

  async replaceCorpus(groups: readonly SourceChunkGroup[]): Promise<number> {
    const preparedGroups = groups.map((group): PreparedGroup => ({
      source: group.source,
      chunks: group.chunks.map((chunk) => prepareChunk(chunk)),
    }));

    return this.database.getClient().$transaction(async (transaction) => {
      await acquireCorpusReplacementLock(transaction);
      let inserted = 0;
      for (const group of preparedGroups) {
        inserted += await replaceSourceInTransaction(transaction, group.source, group.chunks);
      }
      await deleteSourcesNotInTransaction(
        transaction,
        preparedGroups.map((group) => group.source),
      );
      return inserted;
    }, CORPUS_TRANSACTION_OPTIONS);
  }

  async deleteSourcesNotIn(sources: readonly string[]): Promise<number> {
    return this.database.getClient().$transaction(async (transaction) => {
      await acquireCorpusReplacementLock(transaction);
      return deleteSourcesNotInTransaction(transaction, sources);
    }, CORPUS_TRANSACTION_OPTIONS);
  }

  async searchByEmbedding(
    embedding: readonly number[],
    topK: number,
  ): Promise<readonly RetrievedChunk[]> {
    const vector = serializeVector(embedding);
    validateTopK(topK);
    const efSearch = Math.min(Math.max(topK, 40), 1000);

    const rows = await this.database.getClient().$transaction(async (transaction) => {
      await transaction.$executeRaw`
        SELECT set_config(${"hnsw.iterative_scan"}, ${"strict_order"}, true)
      `;
      await transaction.$executeRaw`
        SELECT set_config(${"hnsw.ef_search"}, ${String(efSearch)}, true)
      `;

      let resultRows = await fetchNearestChunks(transaction, vector, topK);
      if (resultRows.length < topK) {
        await transaction.$executeRaw`
          SELECT set_config(${"enable_indexscan"}, ${"off"}, true)
        `;
        await transaction.$executeRaw`
          SELECT set_config(${"enable_indexonlyscan"}, ${"off"}, true)
        `;
        await transaction.$executeRaw`
          SELECT set_config(${"enable_bitmapscan"}, ${"off"}, true)
        `;
        resultRows = await fetchNearestChunks(transaction, vector, topK);
      }
      return resultRows;
    });

    return rows.map(retrievedRowToChunk).sort(compareRetrievedChunks);
  }
}

async function acquireCorpusReplacementLock(transaction: Prisma.TransactionClient): Promise<void> {
  await transaction.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${CORPUS_REPLACEMENT_LOCK_KEY}, 0))
  `;
}

async function replaceSourceInTransaction(
  transaction: Prisma.TransactionClient,
  source: string,
  prepared: readonly PreparedChunk[],
): Promise<number> {
  await transaction.$executeRaw`
    DELETE FROM "DocumentChunk"
    WHERE "source" = ${source}
  `;

  for (let offset = 0; offset < prepared.length; offset += INSERT_BATCH_SIZE) {
    const batch = prepared.slice(offset, offset + INSERT_BATCH_SIZE);
    const rows = batch.map(
      (chunk) => Prisma.sql`(
        ${chunk.chunkId},
        ${source},
        ${chunk.heading},
        ${chunk.content},
        ${chunk.contentHash},
        ${chunk.embedding}::vector
      )`,
    );
    await transaction.$executeRaw`
      INSERT INTO "DocumentChunk" ("chunkId", "source", "heading", "content", "contentHash", "embedding")
      VALUES ${Prisma.join(rows)}
    `;
  }

  return prepared.length;
}

async function deleteSourcesNotInTransaction(
  transaction: Prisma.TransactionClient,
  sources: readonly string[],
): Promise<number> {
  if (sources.length === 0) {
    return transaction.$executeRaw`
      DELETE FROM "DocumentChunk"
    `;
  }

  return transaction.$executeRaw`
    DELETE FROM "DocumentChunk"
    WHERE "source" NOT IN (${Prisma.join(sources)})
  `;
}

async function fetchNearestChunks(
  transaction: Prisma.TransactionClient,
  vector: string,
  topK: number,
): Promise<RetrievedChunk[]> {
  return transaction.$queryRaw<RetrievedChunk[]>`
    SELECT
      "chunkId",
      "source",
      "heading",
      "content",
      ("embedding" <=> ${vector}::vector)::float8 AS "distance"
    FROM "DocumentChunk"
    ORDER BY "embedding" <=> ${vector}::vector ASC, "chunkId" ASC
    LIMIT ${topK}
  `;
}

function retrievedRowToChunk(row: RetrievedChunk): RetrievedChunk {
  return {
    chunkId: row.chunkId,
    source: row.source,
    heading: row.heading,
    content: row.content,
    distance: row.distance,
  };
}

function compareRetrievedChunks(left: RetrievedChunk, right: RetrievedChunk): number {
  if (left.distance !== right.distance) {
    return left.distance - right.distance;
  }
  if (left.chunkId < right.chunkId) {
    return -1;
  }
  if (left.chunkId > right.chunkId) {
    return 1;
  }
  return 0;
}

function prepareChunk(chunk: PersistableChunk): PreparedChunk {
  return {
    chunkId: chunk.chunkId,
    heading: chunk.heading,
    content: chunk.content,
    contentHash: chunk.contentHash,
    embedding: serializeVector(chunk.embedding),
  };
}

function serializeVector(embedding: readonly number[]): string {
  if (!Array.isArray(embedding) || embedding.length !== EMBEDDING_DIMENSION) {
    throw new RangeError(INVALID_EMBEDDING_ERROR);
  }

  const components: string[] = [];
  let hasNonZeroFloat32Component = false;
  for (let index = 0; index < EMBEDDING_DIMENSION; index += 1) {
    if (!Object.hasOwn(embedding, index)) {
      throw new RangeError(INVALID_EMBEDDING_ERROR);
    }
    const value: unknown = embedding[index];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new RangeError(INVALID_EMBEDDING_ERROR);
    }
    const float32Value = Math.fround(value);
    if (!Number.isFinite(float32Value)) {
      throw new RangeError(INVALID_EMBEDDING_ERROR);
    }
    if (float32Value !== 0) {
      hasNonZeroFloat32Component = true;
    }
    components.push(String(value));
  }

  if (!hasNonZeroFloat32Component) {
    throw new RangeError(INVALID_EMBEDDING_ERROR);
  }

  return `[${components.join(",")}]`;
}

function validateTopK(topK: number): void {
  if (typeof topK !== "number" || !Number.isSafeInteger(topK) || topK <= 0) {
    throw new RangeError(INVALID_TOP_K_ERROR);
  }
}
