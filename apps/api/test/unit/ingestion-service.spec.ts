import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FakeEmbeddingsProvider } from "../../src/embeddings/index.js";
import { IngestionService, type ChunkerOptions } from "../../src/ingestion/index.js";
import type { ChunkWriteRepository, SourceChunkGroup } from "../../src/retrieval/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-ingestion-port-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

class RecordingWriteRepository implements ChunkWriteRepository {
  readonly calls: (readonly SourceChunkGroup[])[] = [];

  async replaceCorpus(groups: readonly SourceChunkGroup[]): Promise<number> {
    this.calls.push(groups);
    return groups.reduce((sum, group) => sum + group.chunks.length, 0);
  }
}

describe("IngestionService repository port", () => {
  it("writes embedded chunks through ChunkWriteRepository using the provided ChunkerOptions", async () => {
    const dir = makeTempDir();
    writeFileSync(
      path.join(dir, "reglas.md"),
      "# Reglas\n\n## Redondeo\nLos importes se redondean half-up a dos decimales en cada línea.\n",
      "utf8",
    );
    const repository = new RecordingWriteRepository();
    const chunking: ChunkerOptions = { chunkSize: 40, chunkOverlap: 5 };
    const service = new IngestionService(new FakeEmbeddingsProvider(), repository, chunking);

    const summary = await service.ingestCorpus(dir);

    expect(summary.documents).toBe(1);
    expect(summary.chunks).toBeGreaterThan(0);
    expect(repository.calls).toHaveLength(1);
    const groups = repository.calls[0] ?? [];
    expect(groups).toHaveLength(1);
    expect(groups[0]?.source).toBe("reglas.md");
    expect(groups[0]?.chunks).toHaveLength(summary.chunks);
    for (const chunk of groups[0]?.chunks ?? []) {
      expect(chunk.embedding).toHaveLength(384);
      expect(Array.from(chunk.content).length).toBeLessThanOrEqual(chunking.chunkSize);
    }
  });
});
