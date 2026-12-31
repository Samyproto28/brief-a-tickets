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

export interface ChunkSearchRepository {
  searchByEmbedding(embedding: readonly number[], topK: number): Promise<readonly RetrievedChunk[]>;
}

export interface ChunkWriteRepository {
  replaceCorpus(groups: readonly SourceChunkGroup[]): Promise<number>;
}

export type ChunkRepository = ChunkSearchRepository & ChunkWriteRepository;
