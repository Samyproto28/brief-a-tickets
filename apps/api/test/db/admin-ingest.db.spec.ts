import "reflect-metadata";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { INestApplication } from "@nestjs/common";
import { ingestSummarySchema, type IngestSummary } from "@brief-a-tickets/contracts";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { parseConfig, type AppConfig } from "../../src/config/index.js";
import { LazyPrisma } from "../../src/database/index.js";
import {
  EMBEDDING_DIMENSION,
  FakeEmbeddingsProvider,
  LocalEmbeddingsProvider,
  type EmbeddingsProvider,
} from "../../src/embeddings/index.js";
import { JSON_BODY_LIMIT_BYTES } from "../../src/http/json-body.js";
import { ADMIN_RATE_LIMIT_WINDOW_MS } from "../../src/ingestion/admin-rate-limit.js";
import {
  chunkDocument,
  defaultCorpusSourceDir,
  loadCorpus,
  type ChunkerOptions,
} from "../../src/ingestion/index.js";
import { runIngestCli } from "../../src/ingestion/ingest-cli.js";
import { BOUNDARY_INVALID_VECTOR_FIXTURES } from "../helpers/embedding-vector-fixtures.js";
import { listenApp, rawHttpRequest } from "../helpers/raw-http.js";
import { createJsonLogger, type LogSink } from "../../src/logging/index.js";
import { DocumentChunkRepository } from "../../src/retrieval/index.js";

interface StoredRow {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
}

const ADMIN_TOKEN = "SENTINEL_DB_ADMIN_TOKEN_5c6d7e";
const FORWARDED_IP_SENTINEL = "SENTINEL_DB_FORWARDED_IP_9a0b";
const CLIENT_PATH_SENTINEL = "SENTINEL_DB_CLIENT_PATH_1e2f";
const CORPUS_CONTENT_SENTINEL = "Documentación sintética de prueba de un SaaS musical ficticio";
const FIXED_CORPUS_SOURCES = [
  "corpus/music-saas/arquitectura.md",
  "corpus/music-saas/flujos.md",
  "corpus/music-saas/reglas-de-negocio.md",
  "corpus/music-saas/schema.prisma",
];
const ALLOWED_LOG_KEYS = new Set([
  "timestamp",
  "level",
  "event",
  "requestId",
  "method",
  "path",
  "statusCode",
  "durationMs",
]);
const BASE_LOG_SECRETS = [
  ADMIN_TOKEN,
  "Bearer",
  "Authorization",
  FORWARDED_IP_SENTINEL,
  CLIENT_PATH_SENTINEL,
  "127.0.0.1",
  "::1",
  "::ffff:127.0.0.1",
  "postgresql://",
  "brief_a_tickets",
  "corpus/music-saas",
  "reglas-de-negocio.md",
  "art_demo_001",
  CORPUS_CONTENT_SENTINEL,
] as const;
const FIXED_LOG_NOW = new Date("2026-12-29T12:00:00.000Z");

interface InvalidVectorVariant {
  readonly name: string;
  readonly vector: () => readonly number[];
}

const FLOAT32_MAX = 3.4028234663852886e38;

function filledVector(value: number): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, () => value);
}

function singleComponentVector(value: number): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_component, index) =>
    index === 0 ? value : 0,
  );
}

function normalizedVector(): readonly number[] {
  const raw = Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) =>
    Math.sin((index + 1) * 0.37),
  );
  const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0));
  return raw.map((value) => value / norm);
}

function sparseVector(): readonly number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSION);
  vector[0] = 1;
  return vector;
}

const INVALID_VECTOR_VARIANTS: readonly InvalidVectorVariant[] = [
  { name: "float32 overflow 1e39", vector: () => filledVector(1e39) },
  { name: "float32 overflow 1e308", vector: () => filledVector(1e308) },
  { name: "float32 underflow 1e-50", vector: () => filledVector(1e-50) },
  { name: "float32 underflow Number.MIN_VALUE", vector: () => filledVector(Number.MIN_VALUE) },
  { name: "cosine norm underflow 1e-45 filled", vector: () => filledVector(1e-45) },
  { name: "cosine norm underflow 1e-45 single", vector: () => singleComponentVector(1e-45) },
  { name: "cosine norm underflow 1e-25 filled", vector: () => filledVector(1e-25) },
  { name: "cosine norm underflow 1e-25 single", vector: () => singleComponentVector(1e-25) },
  { name: "cosine norm overflow 1e20 filled", vector: () => filledVector(1e20) },
  { name: "cosine norm overflow 1e20 single", vector: () => singleComponentVector(1e20) },
  { name: "cosine norm overflow float32 max filled", vector: () => filledVector(FLOAT32_MAX) },
  {
    name: "cosine norm overflow float32 max single",
    vector: () => singleComponentVector(FLOAT32_MAX),
  },
  { name: "sparse vector with holes", vector: () => sparseVector() },
  { name: "zero vector", vector: () => filledVector(0) },
  ...BOUNDARY_INVALID_VECTOR_FIXTURES,
];

const apps: INestApplication[] = [];
const tempDirs: string[] = [];
let config: AppConfig;
let prisma: LazyPrisma;

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-admin-cli-"));
  tempDirs.push(dir);
  return dir;
}

function writeSections(dir: string, fileName: string, count: number): void {
  const content = Array.from(
    { length: count },
    (_value, index) => `# Sección ${index + 1}\nContenido sintético de prueba ${index + 1}.`,
  ).join("\n");
  writeFileSync(path.join(dir, fileName), content, "utf8");
}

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

function sortRows<T extends { readonly chunkId: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => {
    if (left.chunkId < right.chunkId) {
      return -1;
    }
    if (left.chunkId > right.chunkId) {
      return 1;
    }
    return 0;
  });
}

async function resetChunks(): Promise<void> {
  await prisma.getClient().$executeRaw`TRUNCATE TABLE "DocumentChunk"`;
}

async function listRows(): Promise<readonly StoredRow[]> {
  const rows = await prisma.getClient().$queryRaw<StoredRow[]>`
    SELECT "chunkId", "source", "heading", "content", "contentHash"
    FROM "DocumentChunk"
  `;
  return sortRows(rows);
}

async function pureChunking(
  chunking: ChunkerOptions,
  sourceDir: string = defaultCorpusSourceDir(),
): Promise<{ readonly summary: IngestSummary; readonly rows: readonly StoredRow[] }> {
  const documents = await loadCorpus(sourceDir);
  const rows = sortRows(
    documents.flatMap((document) =>
      chunkDocument(document, chunking).map((draft) => ({
        chunkId: draft.chunkId,
        source: draft.source,
        heading: draft.heading,
        content: draft.content,
        contentHash: draft.contentHash,
      })),
    ),
  );
  return {
    summary: { documents: documents.length, chunks: rows.length },
    rows,
  };
}

async function bootApp(
  options: {
    readonly embeddingsProvider?: EmbeddingsProvider;
    readonly now?: () => number;
    readonly config?: AppConfig;
  } = {},
): Promise<{ app: INestApplication; lines: string[] }> {
  const lines: string[] = [];
  const sink: LogSink = {
    write(line) {
      lines.push(line);
    },
  };
  const app = await createApp(options.config ?? config, {
    logger: createJsonLogger({ sink, now: () => FIXED_LOG_NOW }),
    now: options.now ?? (() => 1_000_000),
    embeddingsProvider: options.embeddingsProvider,
  });
  apps.push(app);
  await app.init();
  return { app, lines };
}

function postIngest(app: INestApplication, body?: Record<string, unknown>) {
  const req = request(app.getHttpServer())
    .post("/api/admin/ingest")
    .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
    .set("X-Forwarded-For", FORWARDED_IP_SENTINEL);
  return body === undefined ? req : req.send(body);
}

function expectNoLeaks(text: string, forbidden: readonly string[]): void {
  for (const value of forbidden) {
    expect(text).not.toContain(value);
  }
}

async function waitAndAssertSafeLogs(
  lines: string[],
  expectedCount: number,
  extraForbidden: readonly string[] = [],
): Promise<void> {
  await waitAndAssertSafeLogsWithStatus(lines, expectedCount, 200, extraForbidden);
}

async function waitAndAssertSafeLogsWithStatus(
  lines: string[],
  expectedCount: number,
  expectedStatus: number,
  extraForbidden: readonly string[] = [],
): Promise<void> {
  await vi.waitFor(() => {
    expect(lines).toHaveLength(expectedCount);
  });
  const serialized = lines.join("");
  for (const line of lines) {
    expect(line.endsWith("\n")).toBe(true);
    const parsed = JSON.parse(line) as Record<string, unknown>;
    for (const key of Object.keys(parsed)) {
      expect(ALLOWED_LOG_KEYS.has(key)).toBe(true);
    }
    expect(parsed).toMatchObject({
      level: "info",
      event: "http_request",
      method: "POST",
      path: "/api/admin/ingest",
      statusCode: expectedStatus,
    });
    expect(typeof parsed.requestId).toBe("string");
    expect(typeof parsed.timestamp).toBe("string");
    expect(typeof parsed.durationMs).toBe("number");
  }
  for (const forbidden of [...BASE_LOG_SECRETS, ...extraForbidden]) {
    expect(serialized).not.toContain(forbidden);
  }
}

beforeAll(() => {
  config = parseConfig({
    APP_ENV: "test",
    LLM_PROVIDER: "fake",
    EMBEDDINGS_PROVIDER: "fake",
    ADMIN_INGEST_ENABLED: "true",
    ADMIN_INGEST_TOKEN: ADMIN_TOKEN,
    CHUNK_SIZE: "800",
    CHUNK_OVERLAP: "100",
    WEB_ORIGIN: "http://localhost:3000",
    ...databaseEnvironment(),
  });
  prisma = new LazyPrisma(config);
});

beforeEach(async () => {
  await resetChunks();
});

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await resetChunks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await resetChunks();
  await prisma.onModuleDestroy();
});

describe("POST /api/admin/ingest with PostgreSQL", () => {
  it("returns 200 with the configured chunking summary and fixed Corpus sources using a valid Bearer token", async () => {
    const { app, lines } = await bootApp();
    const response = await postIngest(app);

    expect(response.status).toBe(200);
    const summary = ingestSummarySchema.parse(response.body);
    expect(summary).toEqual(response.body);
    expect(Object.keys(response.body as Record<string, unknown>).sort()).toEqual([
      "chunks",
      "documents",
    ]);

    const expected = await pureChunking(config.ingestion);
    const defaults = await pureChunking({ chunkSize: 500, chunkOverlap: 75 });
    expect(config.ingestion).toEqual({ chunkSize: 800, chunkOverlap: 100 });
    expect(expected.summary.documents).toBe(4);
    expect(expected.summary.chunks).not.toBe(defaults.summary.chunks);
    expect(summary).toEqual(expected.summary);

    const rows = await listRows();
    expect(rows).toEqual(expected.rows);
    expect([...new Set(rows.map((row) => row.source))].sort()).toEqual(FIXED_CORPUS_SOURCES);
    expect(rows).toHaveLength(summary.chunks);

    expectNoLeaks(response.text, [
      ADMIN_TOKEN,
      FORWARDED_IP_SENTINEL,
      CLIENT_PATH_SENTINEL,
      CORPUS_CONTENT_SENTINEL,
    ]);
    await waitAndAssertSafeLogs(lines, 1);
  }, 30_000);

  it("ingests the full fixed Corpus when CHUNK_SIZE=2 produces more than 5462 chunks", async () => {
    const denseConfig = parseConfig({
      APP_ENV: "test",
      LLM_PROVIDER: "fake",
      EMBEDDINGS_PROVIDER: "fake",
      ADMIN_INGEST_ENABLED: "true",
      ADMIN_INGEST_TOKEN: ADMIN_TOKEN,
      CHUNK_SIZE: "2",
      CHUNK_OVERLAP: "0",
      WEB_ORIGIN: "http://localhost:3000",
      ...databaseEnvironment(),
    });
    const { app, lines } = await bootApp({ config: denseConfig });
    const response = await postIngest(app);

    expect(response.status).toBe(200);
    const summary = ingestSummarySchema.parse(response.body);
    const expected = await pureChunking(denseConfig.ingestion);
    expect(summary).toEqual(expected.summary);
    expect(summary.chunks).toBeGreaterThan(5462);

    const rows = await listRows();
    expect(rows).toEqual(expected.rows);
    expect(rows).toHaveLength(summary.chunks);
    expect([...new Set(rows.map((row) => row.source))].sort()).toEqual(FIXED_CORPUS_SOURCES);
    expectNoLeaks(response.text, [
      ADMIN_TOKEN,
      FORWARDED_IP_SENTINEL,
      CLIENT_PATH_SENTINEL,
      CORPUS_CONTENT_SENTINEL,
    ]);
    await waitAndAssertSafeLogs(lines, 1);
  }, 180_000);

  it("repeats ingestion idempotently with the same summary, sorted chunkIds and rows", async () => {
    const { app, lines } = await bootApp();

    const first = await postIngest(app);
    expect(first.status).toBe(200);
    const firstSummary = ingestSummarySchema.parse(first.body);
    const firstRows = await listRows();
    const firstIds = firstRows.map((row) => row.chunkId);
    expect(new Set(firstIds).size).toBe(firstIds.length);

    const second = await postIngest(app);
    expect(second.status).toBe(200);
    const secondSummary = ingestSummarySchema.parse(second.body);
    const secondRows = await listRows();
    const secondIds = secondRows.map((row) => row.chunkId);

    const expected = await pureChunking(config.ingestion);
    expect(firstSummary).toEqual(expected.summary);
    expect(secondSummary).toEqual(firstSummary);
    expect(firstRows).toEqual(expected.rows);
    expect(secondRows).toEqual(firstRows);
    expect(secondIds).toEqual(firstIds);
    expect(secondRows).toHaveLength(secondSummary.chunks);
    expect([...new Set(secondRows.map((row) => row.source))].sort()).toEqual(FIXED_CORPUS_SOURCES);

    await waitAndAssertSafeLogs(lines, 2);
  }, 30_000);

  it("handles four concurrent authorized requests without 500s and converges on identical rows", async () => {
    const { app, lines } = await bootApp();
    await app.listen(0, "127.0.0.1");

    const responses = await Promise.all(Array.from({ length: 4 }, () => postIngest(app)));

    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(ingestSummarySchema.parse(response.body)).toEqual(responses[0]?.body);
    }
    expect(responses.some((response) => response.text.includes("P2010"))).toBe(false);
    expect(responses.some((response) => response.text.includes("INTERNAL_ERROR"))).toBe(false);

    const expected = await pureChunking(config.ingestion);
    const rows = await listRows();
    expect(rows).toEqual(expected.rows);
    expect(rows).toHaveLength(expected.summary.chunks);
    await waitAndAssertSafeLogsWithStatus(lines, 4, 200);
  }, 30_000);

  it.each(INVALID_VECTOR_VARIANTS)(
    "maps a $name local embeddings vector to 502 PROVIDER_ERROR without writing rows",
    async ({ vector }) => {
      const rowsBefore = await listRows();
      expect(rowsBefore).toEqual([]);
      const embeddingsProvider = new LocalEmbeddingsProvider({
        getRuntime: async () => ({ embed: async (texts) => texts.map(() => vector()) }),
      });
      const { app, lines } = await bootApp({ embeddingsProvider });

      const response = await postIngest(app);
      expect(response.status).toBe(502);
      expect(response.body).toEqual({
        error: { code: "PROVIDER_ERROR", message: "Provider error" },
      });
      expectNoLeaks(response.text, [
        ADMIN_TOKEN,
        FORWARDED_IP_SENTINEL,
        "ProviderError",
        "Prisma",
        "P2010",
        "RangeError",
        "Invalid embedding vector",
        "invalid_vector",
        "stack",
        CORPUS_CONTENT_SENTINEL,
      ]);
      const rowsAfter = await listRows();
      expect(rowsAfter).toEqual(rowsBefore);
      expect(rowsAfter).toEqual([]);

      await waitAndAssertSafeLogsWithStatus(lines, 1, 502);
    },
    30_000,
  );

  it("ingests with a normal LocalEmbeddingsProvider vector and returns 200 with expected rows", async () => {
    const embeddingsProvider = new LocalEmbeddingsProvider({
      getRuntime: async () => ({ embed: async (texts) => texts.map(() => normalizedVector()) }),
    });
    const { app, lines } = await bootApp({ embeddingsProvider });

    const response = await postIngest(app);
    expect(response.status).toBe(200);
    const summary = ingestSummarySchema.parse(response.body);
    const expected = await pureChunking(config.ingestion);
    expect(summary).toEqual(expected.summary);

    const rows = await listRows();
    expect(rows).toEqual(expected.rows);
    expect(rows).toHaveLength(expected.summary.chunks);

    await waitAndAssertSafeLogs(lines, 1);
  }, 30_000);

  it("converges on one complete snapshot when Admin and CLI ingest distinct corpora concurrently", async () => {
    const cliDir = makeTempDir();
    writeSections(cliDir, "cli-uno.md", 10);
    writeSections(cliDir, "cli-dos.md", 6);
    const expectedAdmin = await pureChunking(config.ingestion);
    const expectedCli = await pureChunking(config.ingestion, cliDir);
    expect(expectedAdmin.rows.length).toBeGreaterThan(0);
    expect(expectedCli.rows.length).toBeGreaterThan(0);
    const adminSources = new Set(expectedAdmin.rows.map((row) => row.source));
    const cliSources = new Set(expectedCli.rows.map((row) => row.source));
    expect(cliSources.size).toBeGreaterThan(0);
    expect([...cliSources].some((source) => adminSources.has(source))).toBe(false);

    let clock = 1_000_000;
    const { app, lines } = await bootApp({ now: () => clock });
    const cliEnv = {
      APP_ENV: "test",
      LLM_PROVIDER: "fake",
      EMBEDDINGS_PROVIDER: "fake",
      WEB_ORIGIN: "http://localhost:3000",
      CHUNK_SIZE: String(config.ingestion.chunkSize),
      CHUNK_OVERLAP: String(config.ingestion.chunkOverlap),
      ...databaseEnvironment(),
    };
    const iterations = 5;
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      await resetChunks();
      clock += 60_000;
      const stdout: string[] = [];
      const stderr: string[] = [];
      const [response, exitCode] = await Promise.all([
        postIngest(app),
        runIngestCli({
          argv: ["--source", cliDir],
          env: cliEnv,
          stdout: (text) => {
            stdout.push(text);
          },
          stderr: (text) => {
            stderr.push(text);
          },
        }),
      ]);

      expect(response.status).toBe(200);
      expect(ingestSummarySchema.parse(response.body)).toEqual(expectedAdmin.summary);
      expect(exitCode).toBe(0);
      expect(stderr).toEqual([]);
      expect(stdout).toHaveLength(1);
      expect(ingestSummarySchema.parse(JSON.parse(stdout.join("")))).toEqual(expectedCli.summary);

      const rows = await listRows();
      expect(rows.length).toBeGreaterThan(0);
      expect([expectedAdmin.rows, expectedCli.rows]).toContainEqual(rows);
    }

    await waitAndAssertSafeLogsWithStatus(lines, iterations, 200);
  }, 120_000);

  it("rejects oversized and malformed raw obs-text JSON content types with 413/400 without rows or embeddings", async () => {
    let now = 1_000_000;
    const inner = new FakeEmbeddingsProvider();
    let embedDocumentsCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(text: string): Promise<readonly number[]> {
        return inner.embedQuery(text);
      },
      async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
        embedDocumentsCalls += 1;
        return inner.embedDocuments(texts);
      },
    };
    const rowsBefore = await listRows();
    const { app, lines } = await bootApp({
      embeddingsProvider,
      now: () => now,
    });
    const port = await listenApp(app);
    const contentTypes = [
      "application/json\u00a0",
      "\u00a0application/json",
      "application/json\u00a0; charset=utf-8",
      "application/json\u0080",
    ];
    const oversizedBody = JSON.stringify({
      payload: `SENTINEL_N3_OVERSIZED_${"x".repeat(JSON_BODY_LIMIT_BYTES)}`,
    });
    const malformedBody = "{broken SENTINEL_N3_MALFORMED";

    for (const contentType of contentTypes) {
      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const oversized = await rawHttpRequest(port, {
        headers: [
          ["Authorization", `Bearer ${ADMIN_TOKEN}`],
          ["Content-Type", contentType],
        ],
        body: oversizedBody,
      });
      expect(oversized.status).toBe(413);
      expect(JSON.parse(oversized.body)).toEqual({
        error: { code: "PAYLOAD_TOO_LARGE", message: "Payload too large" },
      });
      expectNoLeaks(oversized.body, [
        "SENTINEL_N3_OVERSIZED",
        "P2010",
        "RangeError",
        "Prisma",
        "entity.too.large",
        "stack",
        " at ",
      ]);
      expect(await listRows()).toEqual(rowsBefore);
      expect(embedDocumentsCalls).toBe(0);

      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const malformed = await rawHttpRequest(port, {
        headers: [
          ["Authorization", `Bearer ${ADMIN_TOKEN}`],
          ["Content-Type", contentType],
        ],
        body: malformedBody,
      });
      expect(malformed.status).toBe(400);
      expect(JSON.parse(malformed.body)).toEqual({
        error: { code: "BAD_REQUEST", message: "Bad request" },
      });
      expectNoLeaks(malformed.body, [
        "SENTINEL_N3_MALFORMED",
        "P2010",
        "RangeError",
        "Prisma",
        "entity.parse.failed",
        "stack",
        " at ",
      ]);
      expect(await listRows()).toEqual(rowsBefore);
      expect(embedDocumentsCalls).toBe(0);
    }

    await vi.waitFor(() => {
      expect(lines).toHaveLength(contentTypes.length * 2);
    });
    for (const line of lines) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      for (const key of Object.keys(parsed)) {
        expect(ALLOWED_LOG_KEYS.has(key)).toBe(true);
      }
      expect(parsed).toMatchObject({
        level: "info",
        event: "http_request",
        method: "POST",
        path: "/api/admin/ingest",
      });
      expect([413, 400]).toContain(parsed.statusCode);
    }
    const serialized = lines.join("");
    for (const forbidden of [
      ...BASE_LOG_SECRETS,
      "SENTINEL_N3_OVERSIZED",
      "SENTINEL_N3_MALFORMED",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  }, 30_000);

  it("rejects unsupported or masked obs-text JSON charsets with 400 without rows or embeddings", async () => {
    let now = 1_000_000;
    const inner = new FakeEmbeddingsProvider();
    let embedDocumentsCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(text: string): Promise<readonly number[]> {
        return inner.embedQuery(text);
      },
      async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
        embedDocumentsCalls += 1;
        return inner.embedDocuments(texts);
      },
    };
    const rowsBefore = await listRows();
    expect(rowsBefore).toEqual([]);
    const { app, lines } = await bootApp({
      embeddingsProvider,
      now: () => now,
    });
    const port = await listenApp(app);
    const contentTypes = [
      "application/json\u00a0; charset=utf-foo",
      "application/json\u00a0; charset=utf-16",
      'application/json\u00a0; foo="a; charset=utf-8"; charset=latin1',
    ];

    for (const contentType of contentTypes) {
      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const response = await rawHttpRequest(port, {
        headers: [
          ["Authorization", `Bearer ${ADMIN_TOKEN}`],
          ["Content-Type", contentType],
        ],
        body: "{}",
      });
      expect(response.status).toBe(400);
      expect(JSON.parse(response.body)).toEqual({
        error: { code: "BAD_REQUEST", message: "Bad request" },
      });
      expect(embedDocumentsCalls).toBe(0);
      expect(await listRows()).toEqual(rowsBefore);
      expectNoLeaks(response.body, [
        "charset",
        "utf-foo",
        "utf-16",
        "latin1",
        "utf-8",
        "foo",
        "SyntaxError",
        "stack",
        "entity.parse.failed",
        " at ",
      ]);
    }

    await waitAndAssertSafeLogsWithStatus(lines, contentTypes.length, 400, [
      "charset",
      "utf-foo",
      "utf-16",
      "latin1",
      "utf-8",
      "SyntaxError",
      "stack",
      " at ",
    ]);
  }, 30_000);

  it("rejects unframed, Content-Length 0 and bodied invalid canonical and obs-text charsets with 400 without rows or embeddings", async () => {
    let now = 1_000_000;
    const inner = new FakeEmbeddingsProvider();
    let embedDocumentsCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(text: string): Promise<readonly number[]> {
        return inner.embedQuery(text);
      },
      async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
        embedDocumentsCalls += 1;
        return inner.embedDocuments(texts);
      },
    };
    const rowsBefore = await listRows();
    expect(rowsBefore).toEqual([]);
    const { app, lines } = await bootApp({
      embeddingsProvider,
      now: () => now,
    });
    const port = await listenApp(app);
    const invalidContentTypes = [
      "application/json; charset=latin1",
      "application/json\u00a0; charset=latin1",
      "application/json; charset=utf-foo",
      "application/json\u00a0; charset=utf-foo",
      "application/json; charset=utf-16",
      "application/json\u00a0; charset=utf-16",
      'application/json; foo="a; charset=utf-8"; charset=latin1',
      'application/json\u00a0; foo="a; charset=utf-8"; charset=latin1',
    ];
    const forbidden = [
      "charset",
      "latin1",
      "utf-foo",
      "utf-16",
      "utf-8",
      "foo",
      "SyntaxError",
      "entity.parse.failed",
      "stack",
      " at ",
    ];
    const cases = [
      { omitContentLength: true, body: undefined },
      { omitContentLength: false, body: undefined },
      { omitContentLength: false, body: "{}" },
    ] as const;
    let requests = 0;

    for (const contentType of invalidContentTypes) {
      for (const testCase of cases) {
        now += ADMIN_RATE_LIMIT_WINDOW_MS;
        const response = await rawHttpRequest(port, {
          headers: [
            ["Authorization", `Bearer ${ADMIN_TOKEN}`],
            ["Content-Type", contentType],
          ],
          ...(testCase.omitContentLength ? { omitContentLength: true } : {}),
          ...(testCase.body === undefined ? {} : { body: testCase.body }),
        });
        expect(response.status, `${contentType} ${JSON.stringify(testCase)}`).toBe(400);
        expect(JSON.parse(response.body)).toEqual({
          error: { code: "BAD_REQUEST", message: "Bad request" },
        });
        expectNoLeaks(response.body, forbidden);
        expect(embedDocumentsCalls).toBe(0);
        expect(await listRows()).toEqual([]);
        requests += 1;
      }
    }

    await waitAndAssertSafeLogsWithStatus(lines, requests, 400, forbidden);
  }, 60_000);

  it("accepts unframed valid canonical and obs-text JSON content types and reaches ingestion and embeddings", async () => {
    let now = 1_000_000;
    const inner = new FakeEmbeddingsProvider();
    let embedDocumentsCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(text: string): Promise<readonly number[]> {
        return inner.embedQuery(text);
      },
      async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
        embedDocumentsCalls += 1;
        return inner.embedDocuments(texts);
      },
    };
    const expected = await pureChunking(config.ingestion);
    const { app, lines } = await bootApp({
      embeddingsProvider,
      now: () => now,
    });
    const port = await listenApp(app);
    const validContentTypes = [
      "application/json",
      "application/json\u00a0; charset=utf-8",
      'application/json\u00a0; foo="a; charset=utf-8"',
    ];

    for (const contentType of validContentTypes) {
      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const callsBefore = embedDocumentsCalls;
      const response = await rawHttpRequest(port, {
        headers: [
          ["Authorization", `Bearer ${ADMIN_TOKEN}`],
          ["Content-Type", contentType],
        ],
        omitContentLength: true,
      });
      expect(response.status).toBe(200);
      expect(ingestSummarySchema.parse(JSON.parse(response.body))).toEqual(expected.summary);
      expect(embedDocumentsCalls).toBeGreaterThan(callsBefore);
      expect(await listRows()).toEqual(expected.rows);
    }

    await waitAndAssertSafeLogsWithStatus(lines, validContentTypes.length, 200, [
      "charset",
      "utf-8",
      "foo",
      "ProviderError",
      "RangeError",
      "Prisma",
    ]);
  }, 60_000);

  it("rejects unframed non-identity Content-Encoding across content types and framing modes with static 400 and no rows or embeddings", async () => {
    let now = 1_000_000;
    const inner = new FakeEmbeddingsProvider();
    let embedDocumentsCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(text: string): Promise<readonly number[]> {
        return inner.embedQuery(text);
      },
      async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
        embedDocumentsCalls += 1;
        return inner.embedDocuments(texts);
      },
    };
    const { app, lines } = await bootApp({
      embeddingsProvider,
      now: () => now,
    });
    const port = await listenApp(app);
    const nonIdentityEncodings = [
      "compress",
      "gzip",
      "deflate",
      "br",
      "x-gzip",
      "x-compress",
      "GZIP",
      "gzip, identity",
    ] as const;
    const contentTypes: readonly (string | undefined)[] = [
      "application/json",
      "application/json; charset=utf-8",
      "application/json\u00a0; charset=utf-8",
      "application/json; charset=latin1",
      undefined,
    ];
    const encodingModes = [
      { name: "unframed", omitContentLength: true, body: undefined },
      { name: "content-length-0", omitContentLength: false, body: undefined },
      { name: "body", omitContentLength: false, body: "{}" },
    ] as const;
    const forbidden = [
      "encoding",
      "unsupported",
      "compress",
      "gzip",
      "deflate",
      "x-gzip",
      "x-compress",
      "charset",
      "latin1",
      "utf-8",
      "SyntaxError",
      "entity.parse.failed",
      "stack",
      " at ",
    ];
    let requests = 0;
    expect(await listRows()).toEqual([]);

    for (const encoding of nonIdentityEncodings) {
      for (const contentType of contentTypes) {
        for (const mode of encodingModes) {
          now += ADMIN_RATE_LIMIT_WINDOW_MS;
          const headers: (readonly [string, string])[] = [
            ["Authorization", `Bearer ${ADMIN_TOKEN}`],
            ["Content-Encoding", encoding],
          ];
          if (contentType !== undefined) {
            headers.push(["Content-Type", contentType]);
          }
          const response = await rawHttpRequest(port, {
            headers,
            ...(mode.omitContentLength ? { omitContentLength: true } : {}),
            ...(mode.body === undefined ? {} : { body: mode.body }),
          });
          const label = `${encoding} | ${contentType ?? "<none>"} | ${mode.name}`;
          expect(response.status, label).toBe(400);
          expect(JSON.parse(response.body)).toEqual({
            error: { code: "BAD_REQUEST", message: "Bad request" },
          });
          expectNoLeaks(response.body, forbidden);
          expect(embedDocumentsCalls, label).toBe(0);
          expect(await listRows(), label).toEqual([]);
          requests += 1;
        }
      }
    }

    expect(requests).toBe(nonIdentityEncodings.length * contentTypes.length * encodingModes.length);
    await waitAndAssertSafeLogsWithStatus(lines, requests, 400, forbidden);
  }, 120_000);

  it("accepts unframed absent, empty and identity Content-Encoding across valid content types with 200, expected rows and idempotent state", async () => {
    let now = 1_000_000;
    const inner = new FakeEmbeddingsProvider();
    let embedDocumentsCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(text: string): Promise<readonly number[]> {
        return inner.embedQuery(text);
      },
      async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
        embedDocumentsCalls += 1;
        return inner.embedDocuments(texts);
      },
    };
    const expected = await pureChunking(config.ingestion);
    const { app, lines } = await bootApp({
      embeddingsProvider,
      now: () => now,
    });
    const port = await listenApp(app);
    const validContentTypes: readonly (string | undefined)[] = [
      "application/json",
      "application/json; charset=utf-8",
      "application/json\u00a0; charset=utf-8",
      undefined,
    ];
    const encodingCases: readonly {
      readonly label: string;
      readonly headers: readonly (readonly [string, string])[];
    }[] = [
      { label: "absent", headers: [] },
      { label: "empty", headers: [["Content-Encoding", ""]] },
      { label: "identity", headers: [["Content-Encoding", "identity"]] },
    ];
    let requests = 0;
    let firstRows: readonly StoredRow[] | undefined;

    for (const encodingCase of encodingCases) {
      for (const contentType of validContentTypes) {
        now += ADMIN_RATE_LIMIT_WINDOW_MS;
        const callsBefore = embedDocumentsCalls;
        const headers: (readonly [string, string])[] = [
          ["Authorization", `Bearer ${ADMIN_TOKEN}`],
          ...encodingCase.headers,
        ];
        if (contentType !== undefined) {
          headers.push(["Content-Type", contentType]);
        }
        const response = await rawHttpRequest(port, {
          headers,
          omitContentLength: true,
        });
        const label = `${encodingCase.label} | ${contentType ?? "<none>"}`;
        expect(response.status, label).toBe(200);
        expect(ingestSummarySchema.parse(JSON.parse(response.body)), label).toEqual(
          expected.summary,
        );
        expect(embedDocumentsCalls, label).toBeGreaterThan(callsBefore);
        expectNoLeaks(response.body, ["encoding", "identity", "charset", "utf-8", "ProviderError"]);
        const rows = await listRows();
        expect(rows, label).toEqual(expected.rows);
        expect([...new Set(rows.map((row) => row.chunkId))].length, label).toBe(rows.length);
        if (firstRows === undefined) {
          firstRows = rows;
        }
        expect(rows, label).toEqual(firstRows);
        requests += 1;
      }
    }

    expect(firstRows).toEqual(expected.rows);
    await waitAndAssertSafeLogsWithStatus(lines, requests, 200, [
      "encoding",
      "identity",
      "charset",
      "utf-8",
      "ProviderError",
      "RangeError",
      "Prisma",
    ]);
  }, 120_000);

  it("rolls back ingested sources when a seeded chunkId conflicts mid-transaction", async () => {
    const expected = await pureChunking(config.ingestion);
    const lateChunk = expected.rows.find((row) => row.source === "corpus/music-saas/schema.prisma");
    expect(lateChunk).toBeDefined();
    if (lateChunk === undefined) {
      throw new Error("Expected a schema.prisma chunk");
    }
    const embedding = Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) =>
      index === 0 ? 1 : 0,
    );
    const seedRepository = new DocumentChunkRepository(prisma);
    await seedRepository.replaceSource("foreign-conflict.md", [
      {
        chunkId: lateChunk.chunkId,
        source: "foreign-conflict.md",
        heading: lateChunk.heading,
        content: lateChunk.content,
        contentHash: lateChunk.contentHash,
        embedding,
      },
    ]);
    const rowsBefore = await listRows();
    expect(rowsBefore).toHaveLength(1);
    expect(rowsBefore[0]?.source).toBe("foreign-conflict.md");

    const { app, lines } = await bootApp();
    const response = await postIngest(app);
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Internal server error" },
    });
    expectNoLeaks(response.text, [
      ADMIN_TOKEN,
      FORWARDED_IP_SENTINEL,
      "Prisma",
      "P2002",
      "P2010",
      "DocumentChunk",
      "foreign-conflict.md",
      lateChunk.chunkId,
      "stack",
      CORPUS_CONTENT_SENTINEL,
    ]);
    expect(await listRows()).toEqual(rowsBefore);

    await waitAndAssertSafeLogsWithStatus(lines, 1, 500, [
      "foreign-conflict.md",
      lateChunk.chunkId,
    ]);
  }, 30_000);

  it("ignores client source and path fields in the body and ingests only the fixed Corpus", async () => {
    const { app, lines } = await bootApp();
    const maliciousBody = {
      source: `/${CLIENT_PATH_SENTINEL}`,
      path: `../../${CLIENT_PATH_SENTINEL}`,
      sourceDir: `/${CLIENT_PATH_SENTINEL}`,
      documents: 999,
      chunks: 999,
    };

    const response = await postIngest(app, maliciousBody);
    expect(response.status).toBe(200);
    const summary = ingestSummarySchema.parse(response.body);
    const expected = await pureChunking(config.ingestion);
    expect(summary).toEqual(expected.summary);

    const rows = await listRows();
    expect(rows).toEqual(expected.rows);
    expect([...new Set(rows.map((row) => row.source))].sort()).toEqual(FIXED_CORPUS_SOURCES);
    expect(JSON.stringify(rows)).not.toContain(CLIENT_PATH_SENTINEL);

    const matchingRows = await prisma.getClient().$queryRaw<Array<{ readonly count: number }>>`
      SELECT count(*)::int AS "count"
      FROM "DocumentChunk"
      WHERE "source" LIKE ${`%${CLIENT_PATH_SENTINEL}%`}
        OR "content" LIKE ${`%${CLIENT_PATH_SENTINEL}%`}
    `;
    expect(matchingRows[0]?.count).toBe(0);

    expectNoLeaks(response.text, [
      CLIENT_PATH_SENTINEL,
      ADMIN_TOKEN,
      FORWARDED_IP_SENTINEL,
      CORPUS_CONTENT_SENTINEL,
    ]);
    await waitAndAssertSafeLogs(lines, 1, [CLIENT_PATH_SENTINEL]);
  }, 30_000);
});
