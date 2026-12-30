import type { IngestSummary } from "@brief-a-tickets/contracts";
import type { EmbeddingsProvider } from "../embeddings/index.js";
import { ProviderError } from "../providers/provider-error.js";
import type { DocumentChunkRepository, PersistableChunk } from "../retrieval/index.js";
import { chunkDocument, type ChunkerOptions, type ChunkDraft } from "./chunker.js";
import { CorpusLoadError, loadCorpus } from "./corpus-loader.js";

const EMBEDDING_BATCH_SIZE = 16;

export class IngestionService {
  constructor(
    private readonly embeddings: EmbeddingsProvider,
    private readonly repository: DocumentChunkRepository,
    private readonly chunking: ChunkerOptions,
  ) {}

  async ingestCorpus(sourceDir: string): Promise<IngestSummary> {
    const documents = await loadCorpus(sourceDir);
    if (documents.length === 0) {
      throw new CorpusLoadError("empty");
    }

    const groups = documents.map((document) => ({
      source: document.source,
      drafts: chunkDocument(document, this.chunking),
    }));
    const drafts: readonly ChunkDraft[] = groups.flatMap((group) => group.drafts);
    if (drafts.length === 0) {
      throw new CorpusLoadError("empty");
    }

    const embeddedVectors: (readonly number[])[] = [];
    for (let offset = 0; offset < drafts.length; offset += EMBEDDING_BATCH_SIZE) {
      const batch = drafts.slice(offset, offset + EMBEDDING_BATCH_SIZE);
      const vectors = await this.embeddings.embedDocuments(batch.map((draft) => draft.content));
      if (!Array.isArray(vectors) || vectors.length !== batch.length) {
        throw new ProviderError("invalid_vector");
      }
      for (const vector of vectors) {
        if (vector === undefined) {
          throw new ProviderError("invalid_vector");
        }
        embeddedVectors.push(vector);
      }
    }

    let cursor = 0;
    const persistableGroups = groups.map((group) => ({
      source: group.source,
      chunks: group.drafts.map((draft): PersistableChunk => {
        const embedding = embeddedVectors[cursor];
        cursor += 1;
        if (embedding === undefined) {
          throw new ProviderError("invalid_vector");
        }
        return { ...draft, embedding };
      }),
    }));

    for (const group of persistableGroups) {
      await this.repository.replaceSource(group.source, group.chunks);
    }
    await this.repository.deleteSourcesNotIn(persistableGroups.map((group) => group.source));

    return { documents: documents.length, chunks: drafts.length };
  }
}
