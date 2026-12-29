import type { AppConfig } from "../config/index.js";
import type { EmbeddingsProvider } from "../embeddings/index.js";
import type { DocumentChunkRepository, RetrievedChunk } from "./document-chunk.repository.js";

export class RetrievalService {
  constructor(
    private readonly embeddings: EmbeddingsProvider,
    private readonly repository: DocumentChunkRepository,
    private readonly config: AppConfig,
  ) {}

  async retrieve(text: string): Promise<readonly RetrievedChunk[]> {
    const embedding = await this.embeddings.embedQuery(text);
    return this.repository.searchByEmbedding(embedding, this.config.retrieval.topK);
  }
}
