CREATE TABLE "DocumentChunk" (
  "chunkId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "heading" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "embedding" vector(384) NOT NULL,
  CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("chunkId")
);

CREATE INDEX "DocumentChunk_source_idx" ON "DocumentChunk" ("source");

CREATE INDEX "DocumentChunk_embedding_hnsw_cosine_idx"
  ON "DocumentChunk" USING hnsw ("embedding" vector_cosine_ops);
