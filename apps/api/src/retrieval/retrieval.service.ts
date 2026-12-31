import type { EmbeddingsProvider } from "../embeddings/index.js";
import type { ChunkSearchRepository, RetrievedChunk } from "./chunk-repository.js";

export class RetrievalService {
  constructor(
    private readonly embeddings: EmbeddingsProvider,
    private readonly repository: ChunkSearchRepository,
    private readonly topK: number,
  ) {}

  async retrieve(text: string): Promise<readonly RetrievedChunk[]> {
    const embedding = await this.embeddings.embedQuery(text);
    return this.repository.searchByEmbedding(embedding, this.topK);
  }
}
