import "reflect-metadata";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config/index.js";
import { LazyPrisma } from "../../src/database/index.js";
import {
  FakeEmbeddingsProvider,
  ProviderError,
  type EmbeddingsProvider,
} from "../../src/embeddings/index.js";
import {
  CorpusLoadError,
  IngestionService,
  defaultCorpusSourceDir,
  type ChunkerOptions,
  type CorpusLoadFailureReason,
} from "../../src/ingestion/index.js";
import { DocumentChunkRepository } from "../../src/retrieval/index.js";

interface StoredChunk {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
}

const DEFAULT_CHUNKING: ChunkerOptions = { chunkSize: 500, chunkOverlap: 75 };
const tempDirs: string[] = [];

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

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-ingestion-"));
  tempDirs.push(dir);
  return dir;
}

function isWellFormed(value: string): boolean {
  try {
    encodeURIComponent(value);
    return true;
  } catch {
    return false;
  }
}

function writeManySections(dir: string, fileName: string, count: number): void {
  const content = Array.from(
    { length: count },
    (_value, index) => `# Sección ${index + 1}\nContenido sintético de prueba ${index + 1}.`,
  ).join("\n");
  writeFileSync(path.join(dir, fileName), content, "utf8");
}

class RecordingEmbeddingsProvider implements EmbeddingsProvider {
  readonly batchSizes: number[] = [];
  readonly inner = new FakeEmbeddingsProvider();
  inFlight = 0;
  maxInFlight = 0;
  delayMs = 0;
  failOnBatch: number | undefined;
  failure: Error | undefined;
  shortBatch: number | undefined;

  async embedQuery(text: string): Promise<readonly number[]> {
    return this.inner.embedQuery(text);
  }

  async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
    const batchNumber = this.batchSizes.length + 1;
    this.batchSizes.push(texts.length);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.delayMs > 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, this.delayMs);
        });
      }
      if (this.failOnBatch === batchNumber && this.failure !== undefined) {
        throw this.failure;
      }
      const vectors = await this.inner.embedDocuments(texts);
      if (this.shortBatch === batchNumber) {
        return vectors.slice(0, -1);
      }
      return vectors;
    } finally {
      this.inFlight -= 1;
    }
  }
}

let prisma: LazyPrisma;
let repository: DocumentChunkRepository;

beforeAll(() => {
  const config = parseConfig({
    APP_ENV: "test",
    WEB_ORIGIN: "http://localhost:3000",
    ...databaseEnvironment(),
  });
  prisma = new LazyPrisma(config);
  repository = new DocumentChunkRepository(prisma);
});

async function resetChunks(): Promise<void> {
  await prisma.getClient().$executeRaw`TRUNCATE TABLE "DocumentChunk"`;
}

beforeEach(async () => {
  await resetChunks();
});

afterEach(async () => {
  await resetChunks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(async () => {
  await resetChunks();
  await prisma.onModuleDestroy();
});

function createService(
  embeddings: EmbeddingsProvider = new FakeEmbeddingsProvider(),
  chunking: ChunkerOptions = DEFAULT_CHUNKING,
): IngestionService {
  return new IngestionService(embeddings, repository, chunking);
}

async function listChunks(): Promise<readonly StoredChunk[]> {
  return prisma.getClient().$queryRaw<StoredChunk[]>`
    SELECT "chunkId", "source", "heading", "content"
    FROM "DocumentChunk"
    ORDER BY "chunkId" ASC
  `;
}

async function idsForSource(source: string): Promise<readonly string[]> {
  const rows = await prisma.getClient().$queryRaw<Array<{ readonly chunkId: string }>>`
    SELECT "chunkId"
    FROM "DocumentChunk"
    WHERE "source" = ${source}
    ORDER BY "chunkId" ASC
  `;
  return rows.map((row) => row.chunkId);
}

async function seedChunk(source: string, chunkId: string): Promise<void> {
  const [embedding] = await new FakeEmbeddingsProvider().embedDocuments([`seed ${chunkId}`]);
  if (embedding === undefined) {
    throw new Error("Seed embedding missing");
  }
  await repository.replaceSource(source, [
    {
      chunkId,
      source,
      heading: "Semilla",
      content: `Contenido sintético de prueba para ${chunkId}.`,
      contentHash: `hash-${chunkId}`,
      embedding,
    },
  ]);
}

async function expectCorpusLoadError(
  action: () => Promise<unknown>,
  reason: CorpusLoadFailureReason,
  forbidden: readonly string[],
): Promise<void> {
  try {
    await action();
  } catch (error) {
    expect(error).toBeInstanceOf(CorpusLoadError);
    if (!(error instanceof CorpusLoadError)) {
      throw error;
    }
    expect(error.reason).toBe(reason);
    expect(error.message.length).toBeGreaterThan(0);
    for (const sentinel of forbidden) {
      expect(error.message).not.toContain(sentinel);
    }
    return;
  }
  throw new Error("Expected CorpusLoadError");
}

describe("IngestionService idempotency and source lifecycle", () => {
  it("repeats ingestion of the repo Corpus with identical summary counts and sorted chunkIds", async () => {
    const service = createService();
    const sourceDir = defaultCorpusSourceDir();

    const first = await service.ingestCorpus(sourceDir);
    const firstRows = await listChunks();

    expect(first.documents).toBe(4);
    expect(first.chunks).toBe(firstRows.length);
    expect(first.chunks).toBeGreaterThan(0);
    expect([...new Set(firstRows.map((row) => row.source))].sort()).toEqual([
      "corpus/music-saas/arquitectura.md",
      "corpus/music-saas/flujos.md",
      "corpus/music-saas/reglas-de-negocio.md",
      "corpus/music-saas/schema.prisma",
    ]);
    expect(new Set(firstRows.map((row) => row.chunkId)).size).toBe(firstRows.length);

    const second = await service.ingestCorpus(sourceDir);
    const secondRows = await listChunks();

    expect(second).toEqual(first);
    expect(secondRows).toEqual(firstRows);
    expect(secondRows.map((row) => row.chunkId)).toEqual(firstRows.map((row) => row.chunkId));
    expect(new Set(secondRows.map((row) => row.chunkId)).size).toBe(secondRows.length);
  });

  it("repeats ingestion of a temp Corpus without duplicates or orphans", async () => {
    const dir = makeTempDir();
    writeFileSync(
      path.join(dir, "arquitectura.md"),
      "# Arquitectura\n\nServicio de catálogo sintético de prueba.\n",
      "utf8",
    );
    writeFileSync(
      path.join(dir, "schema.prisma"),
      "// Esquema sintético de prueba\n\nmodel Artista {\n  id String @id\n}\n",
      "utf8",
    );
    const service = createService();

    const first = await service.ingestCorpus(dir);
    const firstRows = await listChunks();

    expect(first.documents).toBe(2);
    expect(first.chunks).toBe(firstRows.length);
    expect(first.chunks).toBeGreaterThan(0);
    expect([...new Set(firstRows.map((row) => row.source))].sort()).toEqual([
      "arquitectura.md",
      "schema.prisma",
    ]);

    const second = await service.ingestCorpus(dir);
    const secondRows = await listChunks();

    expect(second).toEqual(first);
    expect(secondRows).toEqual(firstRows);
    expect(new Set(secondRows.map((row) => row.chunkId)).size).toBe(secondRows.length);
    expect(secondRows.filter((row) => row.source === "arquitectura.md")).toEqual(
      firstRows.filter((row) => row.source === "arquitectura.md"),
    );
  });

  it("ingests UTF-8 emoji at chunk boundaries with well-formed stored chunks and idempotent re-ingest", async () => {
    const dir = makeTempDir();
    const boundaryBody = `${"a".repeat(10)}😀${"b".repeat(8)}`;
    writeFileSync(path.join(dir, "emoji.md"), `# Emoji\n${boundaryBody}\n`, "utf8");
    const service = createService(new FakeEmbeddingsProvider(), {
      chunkSize: 11,
      chunkOverlap: 0,
    });

    const first = await service.ingestCorpus(dir);
    const firstRows = await listChunks();

    expect(first).toEqual({ documents: 1, chunks: 2 });
    expect(firstRows).toHaveLength(2);
    expect(firstRows.map((row) => row.content).sort()).toEqual(
      [`${"a".repeat(10)}😀`, "b".repeat(8)].sort(),
    );
    for (const row of firstRows) {
      expect(isWellFormed(row.content)).toBe(true);
      expect(Buffer.from(row.content, "utf8").toString("utf8")).toBe(row.content);
    }

    const second = await service.ingestCorpus(dir);
    const secondRows = await listChunks();
    expect(second).toEqual(first);
    expect(secondRows).toEqual(firstRows);
  });

  it("removes stale sources after re-ingesting the current Corpus", async () => {
    const dir = makeTempDir();
    writeFileSync(path.join(dir, "a.md"), "# A\nContenido sintético A.\n", "utf8");
    writeFileSync(path.join(dir, "b.md"), "# B\nContenido sintético B.\n", "utf8");
    await seedChunk("corpus/obsolete.md", "obsolete-1");
    await seedChunk("obsolete-old.md", "obsolete-2");

    const summary = await createService().ingestCorpus(dir);
    const rows = await listChunks();

    expect([...new Set(rows.map((row) => row.source))].sort()).toEqual(["a.md", "b.md"]);
    expect(rows.some((row) => row.chunkId === "obsolete-1")).toBe(false);
    expect(rows.some((row) => row.chunkId === "obsolete-2")).toBe(false);
    expect(summary).toEqual({ documents: 2, chunks: rows.length });
  });

  it("ingests 32768 sources where only one has content without prune bind failures", async () => {
    const dir = makeTempDir();
    for (let index = 0; index < 32_767; index += 1) {
      const fileName = `doc-${String(index).padStart(5, "0")}.md`;
      writeFileSync(path.join(dir, fileName), "", "utf8");
    }
    writeFileSync(
      path.join(dir, "zzz-nonempty.md"),
      "# Contenido\nTexto sintético de prueba no vacío.\n",
      "utf8",
    );
    await seedChunk("obsolete-old.md", "obsolete-1");

    const summary = await createService().ingestCorpus(dir);
    const rows = await listChunks();

    expect(summary.documents).toBe(32_768);
    expect(summary.chunks).toBeGreaterThan(0);
    expect(summary.chunks).toBe(rows.length);
    expect([...new Set(rows.map((row) => row.source))]).toEqual(["zzz-nonempty.md"]);
    expect(rows.some((row) => row.chunkId === "obsolete-1")).toBe(false);
  }, 120_000);

  it("converges on one complete snapshot when two distinct corpora are ingested concurrently", async () => {
    const dirA = makeTempDir();
    const dirB = makeTempDir();
    writeManySections(dirA, "corpus-a-uno.md", 12);
    writeManySections(dirA, "corpus-a-dos.md", 8);
    writeManySections(dirB, "corpus-b-uno.md", 12);
    writeManySections(dirB, "corpus-b-dos.md", 8);

    const summaryA = await createService().ingestCorpus(dirA);
    const rowsA = await listChunks();
    await resetChunks();
    const summaryB = await createService().ingestCorpus(dirB);
    const rowsB = await listChunks();
    await resetChunks();

    expect(rowsA.length).toBeGreaterThan(1);
    expect(rowsB.length).toBeGreaterThan(1);
    const sourcesA = new Set(rowsA.map((row) => row.source));
    const sourcesB = new Set(rowsB.map((row) => row.source));
    expect(sourcesA.size).toBeGreaterThan(0);
    expect(sourcesB.size).toBeGreaterThan(0);
    expect([...sourcesA].some((source) => sourcesB.has(source))).toBe(false);

    for (let iteration = 0; iteration < 15; iteration += 1) {
      await resetChunks();
      const [resultA, resultB] = await Promise.all([
        createService().ingestCorpus(dirA),
        createService().ingestCorpus(dirB),
      ]);

      expect(resultA).toEqual(summaryA);
      expect(resultB).toEqual(summaryB);
      const rows = await listChunks();
      expect(rows.length).toBeGreaterThan(0);
      expect([rowsA, rowsB]).toContainEqual(rows);
    }
  }, 120_000);

  it("replaces only the changed source and keeps the other source chunkIds unchanged", async () => {
    const dir = makeTempDir();
    writeFileSync(path.join(dir, "a.md"), "# A\nContenido original de prueba.\n", "utf8");
    writeFileSync(path.join(dir, "b.md"), "# B\nContenido estable de prueba.\n", "utf8");
    const service = createService();

    await service.ingestCorpus(dir);
    const rowsBefore = await listChunks();
    const aIdsBefore = await idsForSource("a.md");
    const bIdsBefore = await idsForSource("b.md");
    expect(aIdsBefore.length).toBeGreaterThan(0);
    expect(bIdsBefore.length).toBeGreaterThan(0);

    writeFileSync(path.join(dir, "a.md"), "# A\nContenido modificado de prueba.\n", "utf8");
    const summary = await service.ingestCorpus(dir);
    const rowsAfter = await listChunks();
    const aIdsAfter = await idsForSource("a.md");
    const bIdsAfter = await idsForSource("b.md");

    expect(summary.documents).toBe(2);
    expect(summary.chunks).toBe(rowsAfter.length);
    expect(aIdsAfter.length).toBeGreaterThan(0);
    expect(aIdsAfter.some((chunkId) => aIdsBefore.includes(chunkId))).toBe(false);
    expect(bIdsAfter).toEqual(bIdsBefore);
    expect(rowsAfter.filter((row) => row.source === "b.md")).toEqual(
      rowsBefore.filter((row) => row.source === "b.md"),
    );
    expect(rowsAfter.some((row) => row.source !== "a.md" && row.source !== "b.md")).toBe(false);
    for (const oldId of aIdsBefore) {
      expect(rowsAfter.some((row) => row.chunkId === oldId)).toBe(false);
    }
  });
});

describe("IngestionService embeddings batching and failures", () => {
  it("embeds in sequential bounded batches of at most 16 with max in-flight 1", async () => {
    const dir = makeTempDir();
    writeManySections(dir, "many.md", 40);
    const provider = new RecordingEmbeddingsProvider();
    provider.delayMs = 5;

    const summary = await createService(provider).ingestCorpus(dir);
    const rows = await listChunks();

    expect(summary).toEqual({ documents: 1, chunks: 40 });
    expect(rows).toHaveLength(40);
    expect(provider.batchSizes).toEqual([16, 16, 8]);
    expect(provider.batchSizes.every((size) => size > 0 && size <= 16)).toBe(true);
    expect(provider.maxInFlight).toBe(1);
  });

  it("propagates ProviderError without mutating the database", async () => {
    await seedChunk("a.md", "old-a");
    await seedChunk("keep.md", "keep-1");
    const rowsBefore = await listChunks();

    const dir = makeTempDir();
    writeManySections(dir, "a.md", 18);
    const provider = new RecordingEmbeddingsProvider();
    provider.failOnBatch = 2;
    provider.failure = new ProviderError("timeout");

    try {
      await createService(provider).ingestCorpus(dir);
      throw new Error("Expected ingestion to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderError);
      if (!(error instanceof ProviderError)) {
        throw error;
      }
      expect(error.name).toBe("ProviderError");
      expect(error.reason).toBe("timeout");
      expect(error.message).toBe("Provider error");
      expect(error.message).not.toContain(dir);
      expect(error.message).not.toContain("a.md");
      expect(error.message).not.toContain("Sección");
      expect(error.message).not.toContain("[0.");
    }

    expect(provider.batchSizes).toEqual([16, 2]);
    expect(await listChunks()).toEqual(rowsBefore);
    expect(await idsForSource("a.md")).toEqual(["old-a"]);
    expect(await idsForSource("keep.md")).toEqual(["keep-1"]);
  });

  it("rejects a vector count mismatch as ProviderError invalid_vector without DB writes", async () => {
    await seedChunk("keep.md", "keep-1");
    const rowsBefore = await listChunks();

    const dir = makeTempDir();
    writeManySections(dir, "mismatch.md", 18);
    const provider = new RecordingEmbeddingsProvider();
    provider.shortBatch = 2;

    try {
      await createService(provider).ingestCorpus(dir);
      throw new Error("Expected ingestion to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderError);
      if (!(error instanceof ProviderError)) {
        throw error;
      }
      expect(error.reason).toBe("invalid_vector");
      expect(error.message).toBe("Provider error");
    }

    expect(provider.batchSizes).toEqual([16, 2]);
    expect(await listChunks()).toEqual(rowsBefore);
  });
});

describe("IngestionService transactional persistence", () => {
  it("rolls back earlier sources when a later source fails to persist", async () => {
    await seedChunk("seed.md", "seed-1");
    const rowsBefore = await listChunks();
    expect(rowsBefore).toHaveLength(1);

    const dir = makeTempDir();
    writeFileSync(path.join(dir, "a-valid.md"), "# Válido\nContenido válido de prueba.\n", "utf8");
    writeFileSync(path.join(dir, "b-nul.md"), "# Nulo\nContenido con byte \0 nulo.\n", "utf8");

    let caught: unknown;
    try {
      await createService().ingestCorpus(dir);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(CorpusLoadError);
    expect(await listChunks()).toEqual(rowsBefore);
  }, 30_000);
});

describe("IngestionService invalid sources", () => {
  it("rejects invalid, missing, and empty sources without touching existing chunks or calling embeddings", async () => {
    await seedChunk("keep.md", "keep-1");
    const rowsBefore = await listChunks();
    const provider = new RecordingEmbeddingsProvider();
    const service = createService(provider);

    const baseDir = makeTempDir();
    const missingDir = path.join(baseDir, "missing-sentinel");
    await expectCorpusLoadError(() => service.ingestCorpus(missingDir), "missing", [
      baseDir,
      "missing-sentinel",
    ]);

    const emptyDir = path.join(baseDir, "empty-sentinel");
    mkdirSync(emptyDir);
    await expectCorpusLoadError(() => service.ingestCorpus(emptyDir), "empty", [
      emptyDir,
      "empty-sentinel",
    ]);

    const invalidDir = path.join(baseDir, "invalid-utf8-sentinel");
    mkdirSync(invalidDir);
    writeFileSync(
      path.join(invalidDir, "broken.md"),
      Buffer.concat([Buffer.from("CONTENT_SENTINEL_INVALID"), Buffer.from([0xc3, 0x28])]),
    );
    await expectCorpusLoadError(() => service.ingestCorpus(invalidDir), "invalid_encoding", [
      invalidDir,
      "invalid-utf8-sentinel",
      "broken.md",
      "CONTENT_SENTINEL_INVALID",
    ]);

    const blankDir = path.join(baseDir, "blank-sentinel");
    mkdirSync(blankDir);
    writeFileSync(path.join(blankDir, "blank.md"), "\uFEFF \r\n\t ", "utf8");
    await expectCorpusLoadError(() => service.ingestCorpus(blankDir), "empty", [
      blankDir,
      "blank-sentinel",
      "blank.md",
    ]);

    const headingOnlyDir = path.join(baseDir, "heading-only-sentinel");
    mkdirSync(headingOnlyDir);
    writeFileSync(path.join(headingOnlyDir, "heading-only.md"), "# Solo encabezado\n", "utf8");
    await expectCorpusLoadError(() => service.ingestCorpus(headingOnlyDir), "empty", [
      headingOnlyDir,
      "heading-only-sentinel",
      "heading-only.md",
    ]);

    await expectCorpusLoadError(() => service.ingestCorpus("   "), "invalid_source", []);

    expect(provider.batchSizes).toEqual([]);
    expect(await listChunks()).toEqual(rowsBefore);
  });
});
