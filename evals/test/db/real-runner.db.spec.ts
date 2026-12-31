import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import {
  FakeEmbeddingsProvider,
  GENERATION_DEFAULTS,
  chunkDocument,
  createEvaluationRepository,
  loadCorpus,
  normalizeWhitespace,
  verifyLocalModelCache,
  type ChunkDraft,
  type EmbeddingsProvider,
  type EvaluationRepositoryHandle,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type OpenRouterLlmProviderOptions,
} from "@brief-a-tickets/api/eval";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseRealArgs } from "../../src/cli/args.js";
import { readRealEvalEnv } from "../../src/config/real-env.js";
import { createCheckClock } from "../../src/runner/clock.js";
import { RealRuntimeError, runRealEval, type RealEvalDeps } from "../../src/runner/real-runner.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const FIXTURES_DIR = path.join(REPO_ROOT, "evals", "fixtures");
const FIXTURE_CORPUS_DIR = path.join(FIXTURES_DIR, "corpus");
const FIXTURE_HOLDOUT_PATH = path.join(FIXTURES_DIR, "holdout", "holdout.json");
const FIXTURE_HOLDOUT_MANIFEST_PATH = path.join(FIXTURES_DIR, "holdout", "holdout.manifest.json");
const REAL_REPORTS_DIR = path.join(REPO_ROOT, "evals", "reports");
const SEALED_PATH = path.join(REPO_ROOT, ".sealed");
const DEFAULT_MODEL_CACHE_DIR = path.join(REPO_ROOT, "apps", "api", ".cache", "embeddings");
const FREE_MODEL = "test/fake-model:free";
const API_KEY = "evals-db-test-key-not-real";

const tempDirs: string[] = [];

function makeTempDir(prefix = "brief-a-tickets-evals-db-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function listIfExists(directory: string): readonly string[] {
  return existsSync(directory) ? readdirSync(directory).sort() : [];
}

function databaseUrl(): string {
  const value = process.env.EVAL_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!value) {
    throw new Error("EVAL_DATABASE_URL or DATABASE_URL is required to run database tests");
  }
  return value;
}

interface Capture {
  readonly write: (text: string) => void;
  readonly text: () => string;
}

function createCapture(): Capture {
  const chunks: string[] = [];
  return {
    write: (text: string) => {
      chunks.push(text);
    },
    text: () => chunks.join(""),
  };
}

interface ChunkRow {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
  readonly dimension: number;
}

let cleanupHandle: EvaluationRepositoryHandle;
let queryClient: PrismaClient;

beforeAll(() => {
  const url = databaseUrl();
  cleanupHandle = createEvaluationRepository(url);
  queryClient = new PrismaClient({ datasourceUrl: url });
});

async function cleanDocumentChunks(): Promise<void> {
  await cleanupHandle.repository.replaceCorpus([]);
}

beforeEach(cleanDocumentChunks);

afterEach(async () => {
  await cleanDocumentChunks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(async () => {
  await cleanDocumentChunks();
  await cleanupHandle.close();
  await queryClient.$disconnect();
});

async function listChunkRows(): Promise<readonly ChunkRow[]> {
  return queryClient.$queryRaw<ChunkRow[]>`
    SELECT
      "chunkId",
      "source",
      "heading",
      "content",
      "contentHash",
      vector_dims("embedding")::int AS "dimension"
    FROM "DocumentChunk"
    ORDER BY "chunkId" ASC
  `;
}

async function embeddingDistance(chunkId: string, vector: readonly number[]): Promise<number> {
  const serialized = `[${vector.map((component) => Math.fround(component)).join(",")}]`;
  const rows = await queryClient.$queryRaw<{ readonly distance: number }[]>`
    SELECT ("embedding" <=> ${serialized}::vector)::float8 AS "distance"
    FROM "DocumentChunk"
    WHERE "chunkId" = ${chunkId}
  `;
  const row = rows[0];
  if (row === undefined) {
    throw new Error("Missing chunk row for embedding distance");
  }
  return row.distance;
}

function createTempFixtureCorpus(): string {
  const dir = makeTempDir("brief-a-tickets-evals-db-corpus-");
  for (const name of ["flujos.md", "reglas.md", "schema.prisma"]) {
    copyFileSync(path.join(FIXTURE_CORPUS_DIR, name), path.join(dir, name));
  }
  const paragraphs = Array.from(
    { length: 18 },
    (_value, index) =>
      `Párrafo sintético ${index + 1} con contenido suficiente para forzar el particionado por tamaño de chunk y solapamiento del quince por ciento en el corpus de fixture.`,
  );
  writeFileSync(
    path.join(dir, "fixture-largo.md"),
    `# Documento largo de fixture\n\n## Sección larga\n\n${paragraphs.join(" ")}\n`,
    "utf8",
  );
  return dir;
}

async function expectedChunks(
  corpusDir: string,
  chunkSize: number,
): Promise<readonly ChunkDraft[]> {
  const documents = await loadCorpus(corpusDir);
  const chunkOverlap = Math.floor((chunkSize * 15) / 100);
  return documents.flatMap((document) => chunkDocument(document, { chunkSize, chunkOverlap }));
}

class RecordingEmbeddings implements EmbeddingsProvider {
  readonly documentsBatches: string[][] = [];
  private readonly inner = new FakeEmbeddingsProvider();

  async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
    this.documentsBatches.push([...texts]);
    return this.inner.embedDocuments(texts);
  }

  async embedQuery(text: string): Promise<readonly number[]> {
    return this.inner.embedQuery(text);
  }

  allDocumentTexts(): readonly string[] {
    return this.documentsBatches.flat();
  }
}

function buildValidLlmResult(request: LlmRequest): LlmResult {
  const chunk =
    request.retrieval.chunks.find(
      (candidate) => normalizeWhitespace(candidate.content).length >= 12,
    ) ?? request.retrieval.chunks[0];
  if (chunk === undefined) {
    throw new Error("Missing retrieved chunks");
  }
  const quote = Array.from(normalizeWhitespace(chunk.content)).slice(0, 80).join("").trimEnd();
  return {
    text: JSON.stringify({
      tickets: [
        {
          title: "Implementar cambio sintético",
          description: "Cubrir el comportamiento descrito en la fuente recuperada.",
          acceptanceCriteria: ["Cumple el contrato esperado."],
          edgeCases: ["Entrada incompleta."],
          priority: "medium",
          suggestedSchema: "Agregar validación y pruebas.",
          citations: [{ chunkId: chunk.chunkId, quote }],
        },
      ],
    }),
    usage: { inputTokens: 12, outputTokens: 8 },
  };
}

function createFakeLlm(): {
  readonly factory: (options: OpenRouterLlmProviderOptions) => LlmProvider;
  readonly requests: LlmRequest[];
  readonly options: () => OpenRouterLlmProviderOptions | undefined;
  readonly factoryCalls: () => number;
} {
  let options: OpenRouterLlmProviderOptions | undefined;
  let factoryCalls = 0;
  const requests: LlmRequest[] = [];
  return {
    factory: (providerOptions) => {
      factoryCalls += 1;
      options = providerOptions;
      return {
        async generate(request: LlmRequest): Promise<LlmResult> {
          requests.push(request);
          return buildValidLlmResult(request);
        },
      };
    },
    requests,
    options: () => options,
    factoryCalls: () => factoryCalls,
  };
}

function createTrackingRepositoryFactory(): {
  readonly factory: (url: string) => EvaluationRepositoryHandle;
  readonly receivedUrls: string[];
  readonly closeCalls: () => number;
} {
  const receivedUrls: string[] = [];
  let closeCalls = 0;
  return {
    receivedUrls,
    closeCalls: () => closeCalls,
    factory: (url) => {
      receivedUrls.push(url);
      const handle = createEvaluationRepository(url);
      return {
        repository: handle.repository,
        async close() {
          closeCalls += 1;
          await handle.close();
        },
      };
    },
  };
}

interface HoldoutInvocationOptions {
  readonly chunkSize: number;
  readonly topK: number;
  readonly corpusSourceDir: string;
  readonly reportsDir: string;
  readonly repositoryHandleFactory: (databaseUrl: string) => EvaluationRepositoryHandle;
  readonly embeddingsFactory: () => EmbeddingsProvider;
  readonly llmProviderFactory: (options: OpenRouterLlmProviderOptions) => LlmProvider;
  readonly localModelVerifier?: () => Promise<void>;
}

function createHoldoutInvocation(options: HoldoutInvocationOptions): {
  readonly deps: RealEvalDeps;
  readonly stdout: Capture;
  readonly stderr: Capture;
} {
  const args = parseRealArgs(
    [
      "--set",
      "holdout",
      "--holdout",
      FIXTURE_HOLDOUT_PATH,
      "--chunk-size",
      String(options.chunkSize),
      "--top-k",
      String(options.topK),
      "--model",
      FREE_MODEL,
      "--max-budget-usd",
      "1.00",
    ],
    {
      chunkSize: GENERATION_DEFAULTS.chunkSize,
      topK: GENERATION_DEFAULTS.topK,
      model: GENERATION_DEFAULTS.llmModel,
    },
  );
  const env = readRealEvalEnv({
    model: FREE_MODEL,
    env: {
      EVAL_DATABASE_URL: databaseUrl(),
      OPENROUTER_API_KEY_EVALS: API_KEY,
    },
  });
  const stdout = createCapture();
  const stderr = createCapture();
  const deps: RealEvalDeps = {
    args,
    env,
    clock: createCheckClock(),
    repoRoot: REPO_ROOT,
    holdoutManifestPath: FIXTURE_HOLDOUT_MANIFEST_PATH,
    corpusSourceDir: options.corpusSourceDir,
    reportsDir: options.reportsDir,
    repositoryHandleFactory: options.repositoryHandleFactory,
    embeddingsFactory: options.embeddingsFactory,
    llmProviderFactory: options.llmProviderFactory,
    localModelVerifier: options.localModelVerifier ?? (async () => undefined),
    stdout: stdout.write,
    stderr: stderr.write,
  };
  return { deps, stdout, stderr };
}

async function runHoldout(options: HoldoutInvocationOptions): Promise<{
  readonly result: Awaited<ReturnType<typeof runRealEval>>;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const invocation = createHoldoutInvocation(options);
  const result = await runRealEval(invocation.deps);
  return { result, stdout: invocation.stdout.text(), stderr: invocation.stderr.text() };
}

function sortedExpectedRows(drafts: readonly ChunkDraft[]): readonly {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
}[] {
  return drafts
    .map((draft) => ({
      chunkId: draft.chunkId,
      source: draft.source,
      heading: draft.heading,
      content: draft.content,
      contentHash: draft.contentHash,
    }))
    .sort((left, right) => left.chunkId.localeCompare(right.chunkId));
}

function sortedActualRows(rows: readonly ChunkRow[]): readonly {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
}[] {
  return rows
    .map((row) => ({
      chunkId: row.chunkId,
      source: row.source,
      heading: row.heading,
      content: row.content,
      contentHash: row.contentHash,
    }))
    .sort((left, right) => left.chunkId.localeCompare(right.chunkId));
}

function readReportJson(reportsDir: string): Record<string, unknown> {
  const file = listIfExists(reportsDir).find((name) => name.endsWith(".json"));
  if (file === undefined) {
    throw new Error("Expected a JSON report file");
  }
  return JSON.parse(readFileSync(path.join(reportsDir, file), "utf8")) as Record<string, unknown>;
}

describe("runRealEval with PostgreSQL/pgvector and fake providers", () => {
  it("re-ingests with effective chunk/overlap, replaces chunks, re-embeds and honors topK", async () => {
    const corpusDir = createTempFixtureCorpus();
    const expected300 = await expectedChunks(corpusDir, 300);
    const expected500 = await expectedChunks(corpusDir, 500);
    const expected300Ids = new Set(expected300.map((chunk) => chunk.chunkId));
    const expected500Ids = new Set(expected500.map((chunk) => chunk.chunkId));
    const oldOnlyIds = expected300
      .map((chunk) => chunk.chunkId)
      .filter((chunkId) => !expected500Ids.has(chunkId));

    expect(expected300.length).toBeGreaterThan(expected500.length);
    expect(expected500.length).toBeGreaterThanOrEqual(7);
    expect(oldOnlyIds.length).toBeGreaterThan(0);
    expect(expected300.some((chunk) => chunk.source === "reglas.md")).toBe(true);

    const trackingRepo = createTrackingRepositoryFactory();
    const embeddings = new RecordingEmbeddings();
    const llm = createFakeLlm();
    const reports300Dir = makeTempDir("brief-a-tickets-evals-db-reports-300-");
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);
    const defaultCacheBefore = existsSync(DEFAULT_MODEL_CACHE_DIR);

    const run300 = await runHoldout({
      chunkSize: 300,
      topK: 3,
      corpusSourceDir: corpusDir,
      reportsDir: reports300Dir,
      repositoryHandleFactory: trackingRepo.factory,
      embeddingsFactory: () => embeddings,
      llmProviderFactory: llm.factory,
    });

    expect(run300.result.exitCode).toBe(1);
    expect(run300.result.report.complete).toBe(true);
    expect(run300.result.report.stopReason).toBeNull();
    expect(run300.result.report.config).toMatchObject({
      mode: "real",
      set: "holdout",
      model: FREE_MODEL,
      chunkSize: 300,
      chunkOverlap: 45,
      topK: 3,
    });
    expect(run300.result.reportPaths).toBeDefined();
    expect(listIfExists(reports300Dir)).toHaveLength(2);
    expect(run300.stderr).toBe("");
    expect(trackingRepo.receivedUrls).toEqual([databaseUrl()]);
    expect(trackingRepo.closeCalls()).toBe(1);
    expect(llm.factoryCalls()).toBe(1);
    expect(llm.options()).toEqual({
      apiKey: API_KEY,
      model: FREE_MODEL,
      timeoutMs: GENERATION_DEFAULTS.llmTimeoutMs,
      maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
    });

    const rows300 = await listChunkRows();
    expect(rows300).toHaveLength(expected300.length);
    expect(sortedActualRows(rows300)).toEqual(sortedExpectedRows(expected300));
    expect(rows300.every((row) => row.dimension === 384)).toBe(true);
    expect(embeddings.allDocumentTexts()).toEqual(expected300.map((chunk) => chunk.content));
    expect(embeddings.documentsBatches.length).toBeGreaterThan(0);
    expect(llm.requests).toHaveLength(6);
    expect(llm.requests.every((request) => request.retrieval.chunks.length === 3)).toBe(true);

    const longChunk300 = expected300.find((chunk) => chunk.source === "fixture-largo.md");
    if (longChunk300 === undefined) {
      throw new Error("Expected a chunk from the synthetic long fixture document");
    }
    const fakeEmbeddings = new FakeEmbeddingsProvider();
    const vector300 = await fakeEmbeddings.embedQuery(longChunk300.content);
    expect(await embeddingDistance(longChunk300.chunkId, vector300)).toBeLessThan(1e-5);
    expect(readReportJson(reports300Dir).config).toMatchObject({
      chunkSize: 300,
      chunkOverlap: 45,
      topK: 3,
    });

    const textsBefore500 = embeddings.allDocumentTexts().length;
    const batchesBefore500 = embeddings.documentsBatches.length;
    const requestsBefore500 = llm.requests.length;
    const reports500Dir = makeTempDir("brief-a-tickets-evals-db-reports-500-");
    const run500 = await runHoldout({
      chunkSize: 500,
      topK: 7,
      corpusSourceDir: corpusDir,
      reportsDir: reports500Dir,
      repositoryHandleFactory: trackingRepo.factory,
      embeddingsFactory: () => embeddings,
      llmProviderFactory: llm.factory,
    });

    expect(run500.result.exitCode).toBe(1);
    expect(run500.result.report.complete).toBe(true);
    expect(run500.result.report.stopReason).toBeNull();
    expect(run500.result.report.config).toMatchObject({
      chunkSize: 500,
      chunkOverlap: 75,
      topK: 7,
      set: "holdout",
      model: FREE_MODEL,
    });
    expect(run500.result.reportPaths).toBeDefined();
    expect(listIfExists(reports500Dir)).toHaveLength(2);
    expect(run500.stderr).toBe("");
    expect(trackingRepo.receivedUrls).toEqual([databaseUrl(), databaseUrl()]);
    expect(trackingRepo.closeCalls()).toBe(2);
    expect(embeddings.documentsBatches.length).toBeGreaterThan(batchesBefore500);
    expect(embeddings.allDocumentTexts().slice(textsBefore500)).toEqual(
      expected500.map((chunk) => chunk.content),
    );

    const requests500 = llm.requests.slice(requestsBefore500);
    expect(requests500).toHaveLength(6);
    expect(requests500.every((request) => request.retrieval.chunks.length === 7)).toBe(true);

    const rows500 = await listChunkRows();
    expect(rows500).toHaveLength(expected500.length);
    expect(sortedActualRows(rows500)).toEqual(sortedExpectedRows(expected500));
    expect(rows500.every((row) => row.dimension === 384)).toBe(true);
    const actual500Ids = new Set(rows500.map((row) => row.chunkId));
    expect(actual500Ids.size).toBe(expected500Ids.size);
    expect(oldOnlyIds.every((chunkId) => !actual500Ids.has(chunkId))).toBe(true);
    expect(expected300Ids.size).toBeGreaterThan(0);
    expect(readReportJson(reports500Dir).config).toMatchObject({
      chunkSize: 500,
      chunkOverlap: 75,
      topK: 7,
    });

    const longChunk500 = expected500.find((chunk) => chunk.source === "fixture-largo.md");
    if (longChunk500 === undefined) {
      throw new Error("Expected a chunk from the synthetic long fixture document");
    }
    const vector500 = await fakeEmbeddings.embedQuery(longChunk500.content);
    expect(await embeddingDistance(longChunk500.chunkId, vector500)).toBeLessThan(1e-5);

    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
    expect(existsSync(DEFAULT_MODEL_CACHE_DIR)).toBe(defaultCacheBefore);
    const reportTexts = [
      JSON.stringify(readReportJson(reports300Dir)),
      JSON.stringify(readReportJson(reports500Dir)),
      run300.stdout,
      run500.stdout,
    ];
    for (const text of reportTexts) {
      expect(text).not.toContain(databaseUrl());
      expect(text).not.toContain(API_KEY);
    }
  });

  it("closes the repository handle even when ingestion fails after opening the database", async () => {
    const corpusDir = createTempFixtureCorpus();
    const trackingRepo = createTrackingRepositoryFactory();
    const llm = createFakeLlm();
    const failingEmbeddings: EmbeddingsProvider = {
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        throw new Error("evals-db-embedding-sentinel");
      },
      async embedQuery(): Promise<readonly number[]> {
        throw new Error("evals-db-embedding-sentinel");
      },
    };
    const reportsDir = makeTempDir();
    const invocation = createHoldoutInvocation({
      chunkSize: 500,
      topK: 5,
      corpusSourceDir: corpusDir,
      reportsDir,
      repositoryHandleFactory: trackingRepo.factory,
      embeddingsFactory: () => failingEmbeddings,
      llmProviderFactory: llm.factory,
    });

    let caught: unknown;
    try {
      await runRealEval(invocation.deps);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(RealRuntimeError);
    if (caught instanceof RealRuntimeError) {
      expect(caught.code).toBe("corpus_ingest_failed");
    }
    expect(trackingRepo.receivedUrls).toEqual([databaseUrl()]);
    expect(trackingRepo.closeCalls()).toBe(1);
    expect(llm.requests).toHaveLength(0);
    expect(invocation.stderr.text()).toContain("[corpus_ingest_failed]");
    expect(invocation.stderr.text()).not.toContain("evals-db-embedding-sentinel");
    expect(invocation.stdout.text()).toBe("");
    expect(listIfExists(reportsDir)).toEqual([]);
    expect(await listChunkRows()).toEqual([]);
  });

  it("fails closed on missing or corrupt local model artifacts before DB or provider use", async () => {
    const fixtureDocument = (await loadCorpus(FIXTURE_CORPUS_DIR))[0];
    if (fixtureDocument === undefined) {
      throw new Error("Missing fixture corpus document");
    }
    const draft = chunkDocument(fixtureDocument, { chunkSize: 500, chunkOverlap: 75 })[0];
    if (draft === undefined) {
      throw new Error("Missing fixture chunk");
    }
    const seedEmbeddings = new FakeEmbeddingsProvider();
    const seedVector = await seedEmbeddings.embedQuery(draft.content);
    await cleanupHandle.repository.replaceCorpus([
      {
        source: draft.source,
        chunks: [{ ...draft, embedding: seedVector }],
      },
    ]);
    const seededRows = await listChunkRows();
    expect(seededRows).toHaveLength(1);

    const missingCacheDir = path.join(makeTempDir(), "missing-cache");
    const corruptCacheDir = makeTempDir();
    mkdirSync(path.join(corruptCacheDir, "1_Pooling"), { recursive: true });
    writeFileSync(path.join(corruptCacheDir, "1_Pooling", "config.json"), Buffer.alloc(313, 0));
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);
    const defaultCacheBefore = existsSync(DEFAULT_MODEL_CACHE_DIR);

    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("unexpected fetch");
    }) as typeof fetch;

    try {
      for (const cacheDir of [missingCacheDir, corruptCacheDir]) {
        let repositoryCalls = 0;
        let embeddingsCalls = 0;
        let llmCalls = 0;
        const reportsDir = makeTempDir();
        const invocation = createHoldoutInvocation({
          chunkSize: 500,
          topK: 5,
          corpusSourceDir: FIXTURE_CORPUS_DIR,
          reportsDir,
          repositoryHandleFactory: () => {
            repositoryCalls += 1;
            throw new Error("unexpected repository");
          },
          embeddingsFactory: () => {
            embeddingsCalls += 1;
            throw new Error("unexpected embeddings");
          },
          llmProviderFactory: () => {
            llmCalls += 1;
            throw new Error("unexpected llm");
          },
          localModelVerifier: async () => {
            await verifyLocalModelCache(cacheDir);
          },
        });

        let caught: unknown;
        try {
          await runRealEval(invocation.deps);
        } catch (error) {
          caught = error;
        }

        expect(caught).toBeInstanceOf(RealRuntimeError);
        if (caught instanceof RealRuntimeError) {
          expect(caught.code).toBe("local_model_preflight_failed");
        }
        expect(repositoryCalls).toBe(0);
        expect(embeddingsCalls).toBe(0);
        expect(llmCalls).toBe(0);
        expect(fetchCalls).toBe(0);
        expect(invocation.stdout.text()).toBe("");
        expect(invocation.stderr.text()).toContain("[local_model_preflight_failed]");
        expect(listIfExists(reportsDir)).toEqual([]);
        expect(await listChunkRows()).toEqual(seededRows);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
    expect(existsSync(DEFAULT_MODEL_CACHE_DIR)).toBe(defaultCacheBefore);
  });
});
