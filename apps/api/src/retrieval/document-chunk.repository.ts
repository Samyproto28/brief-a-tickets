import { Prisma } from "@prisma/client";
import { LazyPrisma } from "../database/index.js";
import { EMBEDDING_DIMENSION } from "../embeddings/local-model-manifest.js";
import type { ChunkDraft } from "../ingestion/chunker.js";

export interface PersistableChunk extends ChunkDraft {
  readonly embedding: readonly number[];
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

interface PreparedChunk {
  readonly chunkId: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
  readonly embedding: string;
}

export class DocumentChunkRepository {
  constructor(private readonly database: LazyPrisma) {}

  async replaceSource(source: string, chunks: readonly PersistableChunk[]): Promise<number> {
    const prepared = chunks.map((chunk) => prepareChunk(chunk));

    return this.database.getClient().$transaction(async (transaction) => {
      await transaction.$executeRaw`
        DELETE FROM "DocumentChunk"
        WHERE "source" = ${source}
      `;

      if (prepared.length > 0) {
        const rows = prepared.map(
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
    });
  }

  async deleteSourcesNotIn(sources: readonly string[]): Promise<number> {
    const prisma = this.database.getClient();
    if (sources.length === 0) {
      return prisma.$executeRaw`
        DELETE FROM "DocumentChunk"
      `;
    }

    return prisma.$executeRaw`
      DELETE FROM "DocumentChunk"
      WHERE "source" NOT IN (${Prisma.join(sources)})
    `;
  }

  async searchByEmbedding(
    embedding: readonly number[],
    topK: number,
  ): Promise<readonly RetrievedChunk[]> {
    const vector = serializeVector(embedding);
    validateTopK(topK);

    const rows = await this.database.getClient().$queryRaw<RetrievedChunk[]>`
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

    return rows.map((row) => ({
      chunkId: row.chunkId,
      source: row.source,
      heading: row.heading,
      content: row.content,
      distance: row.distance,
    }));
  }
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
  let hasNonZeroComponent = false;
  for (const value of embedding) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new RangeError(INVALID_EMBEDDING_ERROR);
    }
    if (value !== 0) {
      hasNonZeroComponent = true;
    }
    components.push(String(value));
  }

  if (!hasNonZeroComponent) {
    throw new RangeError(INVALID_EMBEDDING_ERROR);
  }

  return `[${components.join(",")}]`;
}

function validateTopK(topK: number): void {
  if (typeof topK !== "number" || !Number.isSafeInteger(topK) || topK <= 0) {
    throw new RangeError(INVALID_TOP_K_ERROR);
  }
}
