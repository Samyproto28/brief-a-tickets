import {
  EMBEDDING_DIMENSION,
  type ChunkSearchRepository,
  type ChunkWriteRepository,
  type PersistableChunk,
  type RetrievedChunk,
  type SourceChunkGroup,
} from "@brief-a-tickets/api/eval";

interface StoredChunk {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly embedding: readonly number[];
}

const INVALID_EMBEDDING_ERROR = "Invalid embedding vector";
const INVALID_TOP_K_ERROR = "Invalid top K";
const DUPLICATE_CHUNK_ERROR = "Duplicate chunk id";

export class InMemoryChunkRepository implements ChunkSearchRepository, ChunkWriteRepository {
  private chunks = new Map<string, StoredChunk>();

  async replaceCorpus(groups: readonly SourceChunkGroup[]): Promise<number> {
    const preparedGroups = groups.map((group) => ({
      source: group.source,
      chunks: group.chunks.map((chunk) => prepareChunk(group.source, chunk)),
    }));
    const finalGroups = new Map<string, readonly StoredChunk[]>();
    for (const group of preparedGroups) {
      finalGroups.set(group.source, group.chunks);
    }

    const next = new Map<string, StoredChunk>();
    let inserted = 0;
    for (const chunks of finalGroups.values()) {
      if (chunks.length === 0) {
        continue;
      }
      for (const chunk of chunks) {
        if (next.has(chunk.chunkId)) {
          throw new RangeError(DUPLICATE_CHUNK_ERROR);
        }
        next.set(chunk.chunkId, chunk);
      }
      inserted += chunks.length;
    }

    this.chunks = next;
    return inserted;
  }

  async replaceSource(source: string, chunks: readonly PersistableChunk[]): Promise<number> {
    const next = new Map(this.chunks);
    for (const [chunkId, chunk] of next) {
      if (chunk.source === source) {
        next.delete(chunkId);
      }
    }

    const prepared = chunks.map((chunk) => prepareChunk(source, chunk));
    for (const chunk of prepared) {
      if (next.has(chunk.chunkId)) {
        throw new RangeError(DUPLICATE_CHUNK_ERROR);
      }
      next.set(chunk.chunkId, chunk);
    }

    this.chunks = next;
    return prepared.length;
  }

  async searchByEmbedding(
    embedding: readonly number[],
    topK: number,
  ): Promise<readonly RetrievedChunk[]> {
    const query = prepareVector(embedding);
    validateTopK(topK);

    const queryNorm = vectorNorm(query);
    const results: RetrievedChunk[] = [];
    for (const chunk of this.chunks.values()) {
      const cosine = cosineSimilarity(query, queryNorm, chunk.embedding);
      results.push({
        chunkId: chunk.chunkId,
        source: chunk.source,
        heading: chunk.heading,
        content: chunk.content,
        distance: 1 - cosine,
      });
    }

    results.sort(compareRetrievedChunks);
    return results.slice(0, topK);
  }
}

function prepareChunk(source: string, chunk: PersistableChunk): StoredChunk {
  return {
    chunkId: chunk.chunkId,
    source,
    heading: chunk.heading,
    content: chunk.content,
    embedding: prepareVector(chunk.embedding),
  };
}

function prepareVector(value: readonly number[]): readonly number[] {
  if (!Array.isArray(value) || value.length !== EMBEDDING_DIMENSION) {
    throw new RangeError(INVALID_EMBEDDING_ERROR);
  }

  const vector = new Array<number>(EMBEDDING_DIMENSION);
  for (let index = 0; index < EMBEDDING_DIMENSION; index += 1) {
    if (!Object.hasOwn(value, index)) {
      throw new RangeError(INVALID_EMBEDDING_ERROR);
    }
    const component: unknown = value[index];
    if (typeof component !== "number" || !Number.isFinite(component)) {
      throw new RangeError(INVALID_EMBEDDING_ERROR);
    }
    const rounded = Math.fround(component);
    if (!Number.isFinite(rounded)) {
      throw new RangeError(INVALID_EMBEDDING_ERROR);
    }
    vector[index] = rounded;
  }
  return vector;
}

function validateTopK(topK: number): void {
  if (typeof topK !== "number" || !Number.isSafeInteger(topK) || topK <= 0) {
    throw new RangeError(INVALID_TOP_K_ERROR);
  }
}

function vectorNorm(vector: readonly number[]): number {
  let normSquared = 0;
  for (const component of vector) {
    normSquared += component * component;
  }
  return Math.sqrt(normSquared);
}

function cosineSimilarity(
  query: readonly number[],
  queryNorm: number,
  chunk: readonly number[],
): number {
  const chunkNorm = vectorNorm(chunk);
  if (queryNorm === 0 || chunkNorm === 0) {
    return 0;
  }

  let dot = 0;
  for (let index = 0; index < query.length; index += 1) {
    dot += (query[index] ?? 0) * (chunk[index] ?? 0);
  }
  const cosine = dot / (queryNorm * chunkNorm);
  return Math.min(1, Math.max(-1, cosine));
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
