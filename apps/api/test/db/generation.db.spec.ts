import "reflect-metadata";
import { createServer } from "node:net";
import type { INestApplication } from "@nestjs/common";
import {
  apiErrorSchema,
  generationResponseSchema,
  type ApiError,
  type ApiErrorCode,
  type Citation,
  type Ticket,
} from "@brief-a-tickets/contracts";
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
import { normalizeWhitespace } from "../../src/generation/index.js";
import { JSON_BODY_LIMIT_BYTES } from "../../src/http/json-body.js";
import { defaultCorpusSourceDir, IngestionService } from "../../src/ingestion/index.js";
import {
  FakeLlmProvider,
  ProviderError,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
} from "../../src/llm/index.js";
import { createJsonLogger, type LogSink } from "../../src/logging/index.js";
import {
  DocumentChunkRepository,
  RetrievalService,
  type RetrievedChunk,
} from "../../src/retrieval/index.js";
import { BOUNDARY_INVALID_VECTOR_FIXTURES } from "../helpers/embedding-vector-fixtures.js";

interface StoredRow {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
}

interface BootedApp {
  readonly app: INestApplication;
  readonly lines: string[];
}

const CONFIGURED_TOP_K = "3";
const CONFIGURED_MAX_TICKETS = "3";
const CONFIGURED_MAX_OUTPUT_TOKENS = "432";
const CONFIGURED_MODEL = "test/ticket11-model";
const FIXED_LOG_NOW = new Date("2026-12-29T12:00:00.000Z");
const QUERY_SENTINEL = "SENTINEL_QUERY_TICKET11_9f3a";
const AUTH_SENTINEL = "SENTINEL_AUTH_TICKET11_4c7d";
const IP_SENTINEL = "SENTINEL_IP_TICKET11_2b8e";
const BRIEF_SENTINEL = "SENTINEL_BRIEF_TICKET11 liquidar regalías musicales";
const RAW_RESPONSE_SENTINEL = "SENTINEL_RAW_RESPONSE_TICKET11_7e1a";
const SYSTEM_PROMPT_SNIPPET = "You are a technical ticket generation assistant";
const ALLOWED_LOG_KEYS = [
  "durationMs",
  "event",
  "level",
  "method",
  "path",
  "requestId",
  "statusCode",
  "timestamp",
] as const;
const FORBIDDEN_LOG_CONSTANTS = [
  BRIEF_SENTINEL,
  RAW_RESPONSE_SENTINEL,
  SYSTEM_PROMPT_SNIPPET,
  "Return exactly one JSON object",
  "<BRIEF_DATA>",
  "<CHUNKS_DATA>",
  "<PREVIOUS_RESPONSE_DATA>",
  "<REPAIR_ISSUES_DATA>",
  AUTH_SENTINEL,
  "Bearer",
  "Authorization",
  "X-Forwarded-For",
  IP_SENTINEL,
  QUERY_SENTINEL,
  "postgresql://",
  "postgres://",
  "brief_a_tickets",
  "127.0.0.1",
  "::1",
  "::ffff:127.0.0.1",
] as const;

const apps: INestApplication[] = [];
let databaseUrl = "";
let config: AppConfig;
let prisma: LazyPrisma;
let repository: DocumentChunkRepository;
let ingestionService: IngestionService;
let retrievalService: RetrievalService;

class RecordingLlmProvider implements LlmProvider {
  readonly requests: LlmRequest[] = [];
  private readonly inner: LlmProvider;

  constructor(inner: LlmProvider = new FakeLlmProvider()) {
    this.inner = inner;
  }

  async generate(request: LlmRequest): Promise<LlmResult> {
    this.requests.push(request);
    return this.inner.generate(request);
  }
}

class RecordingEmbeddingsProvider implements EmbeddingsProvider {
  readonly queryCalls: string[] = [];
  readonly documentBatches: (readonly string[])[] = [];
  private readonly inner: EmbeddingsProvider;

  constructor(inner: EmbeddingsProvider = new FakeEmbeddingsProvider()) {
    this.inner = inner;
  }

  async embedQuery(text: string): Promise<readonly number[]> {
    this.queryCalls.push(text);
    return this.inner.embedQuery(text);
  }

  async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
    this.documentBatches.push(texts);
    return this.inner.embedDocuments(texts);
  }
}

function databaseEnvironment(): { DATABASE_URL: string; DIRECT_URL: string } {
  const directUrl = process.env.DIRECT_URL;
  const environmentDatabaseUrl = process.env.DATABASE_URL;
  if (!environmentDatabaseUrl || !directUrl) {
    throw new Error("DATABASE_URL and DIRECT_URL are required to run database tests");
  }
  return {
    DATABASE_URL: environmentDatabaseUrl,
    DIRECT_URL: directUrl,
  };
}

function testConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    APP_ENV: "test",
    GENERATION_ENABLED: "true",
    LLM_PROVIDER: "fake",
    EMBEDDINGS_PROVIDER: "fake",
    LLM_MODEL: CONFIGURED_MODEL,
    TOP_K: CONFIGURED_TOP_K,
    MAX_TICKETS: CONFIGURED_MAX_TICKETS,
    MAX_OUTPUT_TOKENS: CONFIGURED_MAX_OUTPUT_TOKENS,
    WEB_ORIGIN: "http://localhost:3000",
    ...databaseEnvironment(),
    ...overrides,
  });
}

async function bootApp(
  options: {
    readonly config?: AppConfig;
    readonly llmProvider?: LlmProvider;
    readonly embeddingsProvider?: EmbeddingsProvider;
  } = {},
): Promise<BootedApp> {
  const lines: string[] = [];
  const sink: LogSink = {
    write(line) {
      lines.push(line);
    },
  };
  const app = await createApp(options.config ?? config, {
    llmProvider: options.llmProvider,
    embeddingsProvider: options.embeddingsProvider,
    logger: createJsonLogger({ sink, now: () => FIXED_LOG_NOW }),
  });
  apps.push(app);
  await app.init();
  return { app, lines };
}

function createScriptedLlm(
  respond: (request: LlmRequest, callIndex: number) => string | Promise<string>,
): { readonly llm: LlmProvider; readonly requests: LlmRequest[] } {
  const requests: LlmRequest[] = [];
  const llm = new FakeLlmProvider({
    respond: (llmRequest) => {
      const callIndex = requests.length;
      requests.push(llmRequest);
      return respond(llmRequest, callIndex);
    },
  });
  return { llm, requests };
}

function postGeneration(app: INestApplication, body: string | Record<string, unknown>) {
  return request(app.getHttpServer())
    .post(`/api/generations?probe=${QUERY_SENTINEL}`)
    .set("Authorization", `Bearer ${AUTH_SENTINEL}`)
    .set("X-Forwarded-For", IP_SENTINEL)
    .set("Content-Type", "application/json")
    .send(body);
}

function expectStaticError(
  response: { readonly body: unknown },
  code: ApiErrorCode,
  message: string,
): ApiError {
  const parsed = apiErrorSchema.parse(response.body);
  expect(parsed).toEqual({ error: { code, message } });
  expect(parsed).toEqual(response.body);
  const body = response.body as Record<string, unknown>;
  expect(Object.keys(body)).toEqual(["error"]);
  const errorBody = body["error"] as Record<string, unknown>;
  expect(Object.keys(errorBody).sort()).toEqual(["code", "message"]);
  return parsed;
}

function expectNoLeaks(text: string, forbidden: readonly string[]): void {
  for (const value of forbidden) {
    expect(text).not.toContain(value);
  }
}

async function waitForLogs(lines: string[], expectedCount: number): Promise<void> {
  await vi.waitFor(() => {
    expect(lines).toHaveLength(expectedCount);
  });
}

function assertSafeLogs(lines: readonly string[], extraForbidden: readonly string[] = []): void {
  for (const line of lines) {
    expect(line.endsWith("\n")).toBe(true);
    expect(line.slice(0, -1)).not.toContain("\n");
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([...ALLOWED_LOG_KEYS]);
    expect(parsed).toMatchObject({
      timestamp: FIXED_LOG_NOW.toISOString(),
      level: "info",
      event: "http_request",
      method: "POST",
      path: "/api/generations",
      statusCode: expect.any(Number),
      durationMs: expect.any(Number),
    });
    expect(typeof parsed.requestId).toBe("string");
  }
  const serialized = lines.join("");
  for (const forbidden of [...FORBIDDEN_LOG_CONSTANTS, databaseUrl, ...extraForbidden]) {
    expect(serialized).not.toContain(forbidden);
  }
}

function requireRequest(requests: readonly LlmRequest[], index: number): LlmRequest {
  const entry = requests[index];
  if (entry === undefined) {
    throw new Error(`Expected LLM request at index ${index}`);
  }
  return entry;
}

function requireChunk(chunks: readonly RetrievedChunk[], index: number): RetrievedChunk {
  const chunk = chunks[index];
  if (chunk === undefined) {
    throw new Error(`Expected retrieved chunk at index ${index}`);
  }
  return chunk;
}

function quoteForChunk(chunk: RetrievedChunk): string {
  const normalized = normalizeWhitespace(chunk.content);
  if (normalized.length < 12) {
    throw new Error("Chunk content is too short for a citation quote");
  }
  return normalized.slice(0, 48).trim();
}

function citationFor(chunk: RetrievedChunk): Citation {
  return { chunkId: chunk.chunkId, quote: quoteForChunk(chunk) };
}

function makeTicket(citations: readonly Citation[], label: string): Ticket {
  return {
    title: `${RAW_RESPONSE_SENTINEL} ${label}`,
    description: `Descripción sintética para ${label}.`,
    acceptanceCriteria: [`Criterio de aceptación para ${label}.`],
    edgeCases: [`Caso borde para ${label}.`],
    priority: "medium",
    suggestedSchema: `Esquema sugerido para ${label}.`,
    citations: [...citations],
  };
}

function sourceForChunk(chunk: RetrievedChunk): Record<string, string> {
  return {
    chunkId: chunk.chunkId,
    source: chunk.source,
    heading: chunk.heading,
    content: chunk.content,
  };
}

function readBlock(content: string, tag: string): string {
  const startTag = `<${tag}>`;
  const endTag = `</${tag}>`;
  const startIndex = content.indexOf(startTag);
  const endIndex = content.indexOf(endTag, startIndex + startTag.length);
  expect(startIndex).toBeGreaterThanOrEqual(0);
  expect(endIndex).toBeGreaterThan(startIndex);
  return content.slice(startIndex + startTag.length, endIndex).trim();
}

function countOccurrences(content: string, token: string): number {
  return content.split(token).length - 1;
}

async function resetChunks(): Promise<void> {
  await prisma.getClient().$executeRaw`TRUNCATE TABLE "DocumentChunk"`;
}

async function seedCorpus(): Promise<void> {
  const summary = await ingestionService.ingestCorpus(defaultCorpusSourceDir());
  expect(summary.documents).toBe(4);
  expect(summary.chunks).toBeGreaterThan(Number(CONFIGURED_TOP_K));
}

async function snapshotChunkRows(): Promise<readonly StoredRow[]> {
  return prisma.getClient().$queryRaw<StoredRow[]>`
    SELECT "chunkId", "source", "heading", "content", "contentHash"
    FROM "DocumentChunk"
    ORDER BY "chunkId" ASC
  `;
}

async function listPublicTables(): Promise<readonly string[]> {
  const rows = await prisma.getClient().$queryRaw<Array<{ readonly tableName: string }>>`
    SELECT table_name AS "tableName"
    FROM information_schema.tables
    WHERE table_schema = 'public'
    ORDER BY table_name ASC
  `;
  return rows.map((row) => row.tableName);
}

function contentFragment(chunk: RetrievedChunk): string {
  return normalizeWhitespace(chunk.content).slice(0, 60);
}

function nearVector(index: number): readonly number[] {
  const vector = Array.from({ length: EMBEDDING_DIMENSION }, () => 0);
  vector[0] = 1;
  vector[1] = (index + 1) / 1_000_000;
  vector[2] = ((index * 37) % 1000) / 1_000_000;
  return vector;
}

function farVector(index: number): readonly number[] {
  const vector = Array.from({ length: EMBEDDING_DIMENSION }, () => 0);
  vector[20] = 1;
  vector[21] = (index + 1) / 1_000_000;
  vector[22] = ((index * 37) % 1000) / 1_000_000;
  return vector;
}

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

function largeChunkSet(
  source: string,
  prefix: string,
  count: number,
  vectorFor: (index: number) => readonly number[],
) {
  return Array.from({ length: count }, (_value, index) => ({
    chunkId: `${prefix}-${String(index).padStart(5, "0")}`,
    source,
    heading: `Sección ${index}`,
    content: `Contenido sintético de la fuente ${prefix} número ${index} para citar.`,
    contentHash: `hash-${prefix}-${index}`,
    embedding: vectorFor(index),
  }));
}

beforeAll(() => {
  databaseUrl = databaseEnvironment().DATABASE_URL;
  config = testConfig();
  prisma = new LazyPrisma(config);
  repository = new DocumentChunkRepository(prisma);
  const embeddings = new FakeEmbeddingsProvider();
  ingestionService = new IngestionService(embeddings, repository, config.ingestion);
  retrievalService = new RetrievalService(embeddings, repository, config.retrieval.topK);
});

beforeEach(async () => {
  await resetChunks();
});

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await resetChunks();
});

afterAll(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await resetChunks();
  await prisma.onModuleDestroy();
});

describe("POST /api/generations feature gate and boundaries", () => {
  it("returns 503 GENERATION_DISABLED before parsing, providers or database when generation is off", async () => {
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("Expected a TCP address");
      }
      const guardedDatabaseUrl = `postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:${address.port}/brief_a_tickets`;
      const llm = new RecordingLlmProvider();
      const embeddings = new RecordingEmbeddingsProvider();
      const { app, lines } = await bootApp({
        config: testConfig({
          GENERATION_ENABLED: "false",
          DATABASE_URL: guardedDatabaseUrl,
          DIRECT_URL: guardedDatabaseUrl,
        }),
        llmProvider: llm,
        embeddingsProvider: embeddings,
      });
      const oversized = JSON.stringify({
        brief: `${BRIEF_SENTINEL}${"x".repeat(JSON_BODY_LIMIT_BYTES)}`,
      });
      const responses = [
        await postGeneration(app, { brief: BRIEF_SENTINEL }),
        await postGeneration(app, "{broken SENTINEL_BROKEN_JSON_TICKET11"),
        await postGeneration(app, oversized),
      ];

      for (const response of responses) {
        expect(response.status).toBe(503);
        expectStaticError(response, "GENERATION_DISABLED", "Generation disabled");
        expectNoLeaks(response.text, [
          BRIEF_SENTINEL,
          QUERY_SENTINEL,
          "SENTINEL_BROKEN_JSON_TICKET11",
          "SyntaxError",
          "stack",
          "Payload too large",
        ]);
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(connections).toBe(0);
      expect(llm.requests).toHaveLength(0);
      expect(embeddings.queryCalls).toHaveLength(0);
      expect(embeddings.documentBatches).toHaveLength(0);
      await waitForLogs(lines, 3);
      assertSafeLogs(lines, ["SENTINEL_BROKEN_JSON_TICKET11"]);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  }, 30_000);

  it("enforces body and Brief limits with static 413/400 envelopes and accepts 20 and 4000 character briefs", async () => {
    await seedCorpus();
    const llm = new RecordingLlmProvider();
    const embeddings = new RecordingEmbeddingsProvider();
    const { app, lines } = await bootApp({ llmProvider: llm, embeddingsProvider: embeddings });
    const oversized = JSON.stringify({
      brief: `${BRIEF_SENTINEL}${"x".repeat(JSON_BODY_LIMIT_BYTES)}`,
    });
    const shortBrief = "x".repeat(20);
    const longBrief = "y".repeat(4000);
    const invalidCases: ReadonlyArray<{
      readonly body: string | Record<string, unknown>;
      readonly status: number;
      readonly code: ApiErrorCode;
      readonly message: string;
      readonly forbidden: readonly string[];
    }> = [
      {
        body: oversized,
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "Payload too large",
        forbidden: [BRIEF_SENTINEL, "SyntaxError", "stack", "entity.too.large"],
      },
      {
        body: "{broken SENTINEL_BROKEN_JSON_TICKET11",
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["SENTINEL_BROKEN_JSON_TICKET11", "SyntaxError", "stack", "entity.parse.failed"],
      },
      {
        body: { brief: "x".repeat(19) },
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["xxxxxxxxxxxxxxxxxxx", "Zod", "too_small"],
      },
      {
        body: { brief: "y".repeat(4001) },
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy", "Zod", "too_big"],
      },
      {
        body: { brief: "" },
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["Zod", "too_small"],
      },
      {
        body: { brief: " ".repeat(25) },
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["Zod", "too_small"],
      },
      {
        body: { brief: BRIEF_SENTINEL, extra: "SENTINEL_EXTRA_FIELD_TICKET11" },
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: [BRIEF_SENTINEL, "SENTINEL_EXTRA_FIELD_TICKET11", "Zod", "unrecognized_keys"],
      },
      {
        body: { brief: 42 },
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["Zod", "invalid_type"],
      },
      {
        body: {},
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["Zod", "invalid_type"],
      },
    ];

    for (const testCase of invalidCases) {
      const response = await postGeneration(app, testCase.body);
      expect(response.status).toBe(testCase.status);
      expectStaticError(response, testCase.code, testCase.message);
      expectNoLeaks(response.text, testCase.forbidden);
    }

    expect(llm.requests).toHaveLength(0);
    expect(embeddings.queryCalls).toHaveLength(0);
    expect(embeddings.documentBatches).toHaveLength(0);

    const shortResponse = await postGeneration(app, { brief: shortBrief });
    expect(shortResponse.status).toBe(200);
    const shortBody = generationResponseSchema.parse(shortResponse.body);
    expect(shortBody).toEqual(shortResponse.body);
    expect(llm.requests).toHaveLength(1);
    expect(requireRequest(llm.requests, 0).retrieval.brief).toBe(shortBrief);
    expect(embeddings.queryCalls).toEqual([shortBrief]);

    const longResponse = await postGeneration(app, { brief: longBrief });
    expect(longResponse.status).toBe(200);
    const longBody = generationResponseSchema.parse(longResponse.body);
    expect(longBody).toEqual(longResponse.body);
    expect(llm.requests).toHaveLength(2);
    expect(requireRequest(llm.requests, 1).retrieval.brief).toBe(longBrief);
    expect(embeddings.queryCalls).toEqual([shortBrief, longBrief]);

    const validationChunk = requireChunk(requireRequest(llm.requests, 0).retrieval.chunks, 0);
    await waitForLogs(lines, invalidCases.length + 2);
    assertSafeLogs(lines, [
      shortBrief,
      longBrief,
      quoteForChunk(validationChunk),
      contentFragment(validationChunk),
    ]);
  }, 30_000);
});

describe("POST /api/generations pipeline with PostgreSQL", () => {
  it("returns a contract-valid response with real server-resolved sources deduped in first-citation order", async () => {
    await seedCorpus();
    expect(config.retrieval.topK).toBe(3);
    expect(config.generation.maxTickets).toBe(3);
    expect(config.llm.maxOutputTokens).toBe(432);

    const scripted = createScriptedLlm((llmRequest) => {
      const chunks = llmRequest.retrieval.chunks;
      const c0 = requireChunk(chunks, 0);
      const c2 = requireChunk(chunks, 2);
      const ticketA = makeTicket(
        [citationFor(c2), citationFor(c0), citationFor(c2)],
        "sources-order-a",
      );
      const ticketB = makeTicket([citationFor(c0)], "sources-order-b");
      return JSON.stringify({ tickets: [ticketA, ticketB] });
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(200);
    const body = generationResponseSchema.parse(response.body);
    expect(body).toEqual(response.body);
    expect(Object.keys(body).sort()).toEqual(["meta", "sources", "tickets"]);

    expect(scripted.requests).toHaveLength(1);
    const llmRequest = requireRequest(scripted.requests, 0);
    expect(llmRequest.maxOutputTokens).toBe(432);
    expect(llmRequest.retrieval.brief).toBe(BRIEF_SENTINEL);
    expect(llmRequest.retrieval.chunks).toHaveLength(3);
    expect(llmRequest.messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(llmRequest.messages[1]?.content).not.toContain("<REPAIR_ISSUES_DATA>");

    const expectedChunks = await retrievalService.retrieve(BRIEF_SENTINEL);
    expect(expectedChunks).toHaveLength(3);
    expect(llmRequest.retrieval.chunks).toEqual(expectedChunks);
    const c0 = requireChunk(expectedChunks, 0);
    const c1 = requireChunk(expectedChunks, 1);
    const c2 = requireChunk(expectedChunks, 2);

    expect(body.tickets).toHaveLength(2);
    expect(body.tickets[0]?.citations.map((citation) => citation.chunkId)).toEqual([
      c2.chunkId,
      c0.chunkId,
      c2.chunkId,
    ]);
    for (const ticket of body.tickets) {
      for (const citation of ticket.citations) {
        const chunk = expectedChunks.find((candidate) => candidate.chunkId === citation.chunkId);
        expect(chunk).toBeDefined();
        expect(normalizeWhitespace(chunk?.content ?? "")).toContain(
          normalizeWhitespace(citation.quote),
        );
      }
    }

    expect(body.sources).toEqual([sourceForChunk(c2), sourceForChunk(c0)]);
    expect(body.sources.map((source) => source.chunkId)).toEqual([c2.chunkId, c0.chunkId]);
    expect(body.sources.some((source) => source.chunkId === c1.chunkId)).toBe(false);
    for (const source of body.sources) {
      expect(Object.keys(source).sort()).toEqual(["chunkId", "content", "heading", "source"]);
      expect(source).not.toHaveProperty("distance");
    }

    expect(body.meta).toEqual({
      promptVersion: "nucleo-rag-v1",
      model: CONFIGURED_MODEL,
      retrievedChunkCount: 3,
      repairAttempts: 0,
    });
    expect(Object.keys(body.meta).sort()).toEqual([
      "model",
      "promptVersion",
      "repairAttempts",
      "retrievedChunkCount",
    ]);
    expectNoLeaks(response.text, [BRIEF_SENTINEL, AUTH_SENTINEL, IP_SENTINEL, QUERY_SENTINEL]);

    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [
      quoteForChunk(c0),
      quoteForChunk(c2),
      contentFragment(c0),
      contentFragment(c2),
    ]);
  }, 30_000);

  it("makes exactly one repair after fenced non-JSON output with safe issues and returns repairAttempts 1", async () => {
    await seedCorpus();
    const firstRaw = [
      `Here is the answer ${RAW_RESPONSE_SENTINEL}_FIRST:`,
      "```json",
      '{"tickets":[]}',
      "```",
    ].join("\n");
    const scripted = createScriptedLlm((llmRequest, callIndex) => {
      if (callIndex === 0) {
        return firstRaw;
      }
      if (callIndex === 1) {
        const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
        return JSON.stringify({ tickets: [makeTicket([citationFor(c0)], "repair-ok")] });
      }
      throw new Error("unexpected third LLM call");
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(200);
    const body = generationResponseSchema.parse(response.body);
    expect(body).toEqual(response.body);
    expect(body.meta.repairAttempts).toBe(1);
    expect(body.meta.retrievedChunkCount).toBe(3);
    expect(body.tickets).toHaveLength(1);
    expect(body.sources).toHaveLength(1);

    expect(scripted.requests).toHaveLength(2);
    const firstRequest = requireRequest(scripted.requests, 0);
    const repairRequest = requireRequest(scripted.requests, 1);
    expect(repairRequest.maxOutputTokens).toBe(432);
    expect(repairRequest.retrieval.brief).toBe(BRIEF_SENTINEL);
    expect(repairRequest.retrieval.chunks).toEqual(firstRequest.retrieval.chunks);
    expect(repairRequest.messages).toHaveLength(2);
    expect(repairRequest.messages[0]?.content).toBe(firstRequest.messages[0]?.content);
    const userMessage = repairRequest.messages[1]?.content ?? "";
    expect(countOccurrences(userMessage, "<PREVIOUS_RESPONSE_DATA>")).toBe(1);
    expect(countOccurrences(userMessage, "</PREVIOUS_RESPONSE_DATA>")).toBe(1);
    expect(countOccurrences(userMessage, "<REPAIR_ISSUES_DATA>")).toBe(1);
    expect(countOccurrences(userMessage, "</REPAIR_ISSUES_DATA>")).toBe(1);
    expect(JSON.parse(readBlock(userMessage, "PREVIOUS_RESPONSE_DATA"))).toBe(firstRaw);
    const issuesBlock = readBlock(userMessage, "REPAIR_ISSUES_DATA");
    expect(JSON.parse(issuesBlock)).toEqual([{ code: "invalid_json" }]);
    expect(issuesBlock).not.toContain(`${RAW_RESPONSE_SENTINEL}_FIRST`);
    expect(issuesBlock).not.toContain("```");
    expect(issuesBlock).not.toContain("Here is the answer");
    expectNoLeaks(response.text, [`${RAW_RESPONSE_SENTINEL}_FIRST`]);

    const repairedChunk = requireChunk(repairRequest.retrieval.chunks, 0);
    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [
      `${RAW_RESPONSE_SENTINEL}_FIRST`,
      quoteForChunk(repairedChunk),
      contentFragment(repairedChunk),
    ]);
  }, 30_000);

  it("repairs schema-invalid output using allowlisted codes and schema-shaped paths only", async () => {
    await seedCorpus();
    const unknownField = "SENTINEL_UNKNOWN_FIELD_TICKET11";
    const unknownValue = "SENTINEL_UNKNOWN_VALUE_TICKET11";
    const badPriority = "SENTINEL_BAD_PRIORITY_TICKET11";
    const extraRootField = "SENTINEL_TICKET11_TOP_EXTRA";
    const rootValue = "SENTINEL_ROOT_VALUE_TICKET11";
    const fakeChunkId = "SENTINEL_CHUNK_ID_TICKET11";
    const fakeQuote = "SENTINEL_QUOTE_TICKET11";
    const schemaInvalid = JSON.stringify({
      tickets: [
        {
          ...makeTicket(
            [{ chunkId: fakeChunkId, quote: fakeQuote }],
            "schema-invalid-first-attempt",
          ),
          priority: badPriority,
          [unknownField]: unknownValue,
        },
      ],
      [extraRootField]: rootValue,
    });
    const scripted = createScriptedLlm((llmRequest, callIndex) => {
      if (callIndex === 0) {
        return schemaInvalid;
      }
      if (callIndex === 1) {
        const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
        return JSON.stringify({ tickets: [makeTicket([citationFor(c0)], "schema-repaired")] });
      }
      throw new Error("unexpected third LLM call");
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(200);
    const body = generationResponseSchema.parse(response.body);
    expect(body.meta.repairAttempts).toBe(1);
    expect(scripted.requests).toHaveLength(2);
    const repairRequest = requireRequest(scripted.requests, 1);
    const userMessage = repairRequest.messages[1]?.content ?? "";
    const issuesBlock = readBlock(userMessage, "REPAIR_ISSUES_DATA");
    const issues = JSON.parse(issuesBlock) as Array<Record<string, unknown>>;
    expect(issues).toEqual(
      expect.arrayContaining([
        { code: "invalid_value", path: "$.tickets[0].priority" },
        { code: "unrecognized_keys", path: "$.tickets[0]" },
        { code: "unrecognized_keys", path: "$" },
      ]),
    );
    for (const issue of issues) {
      expect(Object.keys(issue).sort()).toEqual(["code", "path"]);
      expect(typeof issue.code).toBe("string");
      expect(issue.path).toMatch(
        /^\$(\.(tickets|title|description|acceptanceCriteria|edgeCases|priority|suggestedSchema|citations|chunkId|quote)(\[\d+\])?)*$/,
      );
    }
    expectNoLeaks(issuesBlock, [
      unknownField,
      unknownValue,
      badPriority,
      extraRootField,
      rootValue,
      fakeChunkId,
      fakeQuote,
      RAW_RESPONSE_SENTINEL,
      "Unrecognized key",
      "Invalid option",
      "expected",
      "received",
    ]);
    expectNoLeaks(response.text, [
      unknownField,
      unknownValue,
      badPriority,
      extraRootField,
      rootValue,
      fakeChunkId,
      fakeQuote,
    ]);

    const repairedChunk = requireChunk(repairRequest.retrieval.chunks, 0);
    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [
      unknownField,
      unknownValue,
      badPriority,
      extraRootField,
      rootValue,
      fakeChunkId,
      fakeQuote,
      quoteForChunk(repairedChunk),
      contentFragment(repairedChunk),
    ]);
  }, 30_000);

  it("completes repair when the LLM follows the repair message root shape literally", async () => {
    await seedCorpus();
    const firstRaw = "{broken SENTINEL_LITERAL_REPAIR_TICKET11";
    const scripted = createScriptedLlm((llmRequest, callIndex) => {
      if (callIndex === 0) {
        return firstRaw;
      }
      if (callIndex === 1) {
        const userMessage = llmRequest.messages[1]?.content ?? "";
        const saysRootArray = /return an array/i.test(userMessage);
        const saysRootTicketsObject =
          /root object/i.test(userMessage) && userMessage.includes('"tickets"');
        const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
        const ticket = makeTicket([citationFor(c0)], "literal-repair");
        if (saysRootArray) {
          return JSON.stringify([ticket]);
        }
        if (saysRootTicketsObject) {
          return JSON.stringify({ tickets: [ticket] });
        }
        throw new Error("repair instruction did not ask for a JSON object root with tickets");
      }
      throw new Error("unexpected third LLM call");
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(200);
    const body = generationResponseSchema.parse(response.body);
    expect(body).toEqual(response.body);
    expect(body.meta.repairAttempts).toBe(1);
    expect(body.tickets).toHaveLength(1);
    expect(body.sources).toHaveLength(1);
    expect(scripted.requests).toHaveLength(2);

    const repairedChunk = requireChunk(requireRequest(scripted.requests, 1).retrieval.chunks, 0);
    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [quoteForChunk(repairedChunk), contentFragment(repairedChunk)]);
  }, 30_000);

  it("repairs schema-valid output with fabricated or short citations and reports path-only issues", async () => {
    await seedCorpus();
    const unknownChunk = "SENTINEL_UNKNOWN_CHUNK_TICKET11";
    const fakeQuoteOne = "SENTINEL_FAKE_QUOTE_ONE_TICKET11";
    const fakeQuoteTwo = "SENTINEL_FAKE_QUOTE_TWO_TICKET11";
    const scripted = createScriptedLlm((llmRequest, callIndex) => {
      if (callIndex === 0) {
        const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
        const c1 = requireChunk(llmRequest.retrieval.chunks, 1);
        const c2 = requireChunk(llmRequest.retrieval.chunks, 2);
        const firstTicket = makeTicket(
          [
            { chunkId: unknownChunk, quote: fakeQuoteOne },
            { chunkId: c0.chunkId, quote: fakeQuoteTwo },
            { chunkId: c1.chunkId, quote: "corto" },
          ],
          "citation-invalid-a",
        );
        const secondTicket = makeTicket(
          [{ chunkId: c2.chunkId, quote: `${fakeQuoteTwo} extra` }],
          "citation-invalid-b",
        );
        return JSON.stringify({ tickets: [firstTicket, secondTicket] });
      }
      if (callIndex === 1) {
        const c2 = requireChunk(llmRequest.retrieval.chunks, 2);
        return JSON.stringify({ tickets: [makeTicket([citationFor(c2)], "citation-repaired")] });
      }
      throw new Error("unexpected third LLM call");
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(200);
    const body = generationResponseSchema.parse(response.body);
    expect(body.meta.repairAttempts).toBe(1);
    expect(scripted.requests).toHaveLength(2);
    const repairRequest = requireRequest(scripted.requests, 1);
    const userMessage = repairRequest.messages[1]?.content ?? "";
    const issuesBlock = readBlock(userMessage, "REPAIR_ISSUES_DATA");
    expect(JSON.parse(issuesBlock)).toEqual([
      { code: "chunk_not_retrieved", path: "$.tickets[0].citations[0]" },
      { code: "quote_not_substring", path: "$.tickets[0].citations[1]" },
      { code: "quote_too_short", path: "$.tickets[0].citations[2]" },
      { code: "quote_not_substring", path: "$.tickets[1].citations[0]" },
    ]);
    const firstChunks = requireRequest(scripted.requests, 0).retrieval.chunks;
    const c0 = requireChunk(firstChunks, 0);
    const c1 = requireChunk(firstChunks, 1);
    const c2 = requireChunk(firstChunks, 2);
    expectNoLeaks(issuesBlock, [
      unknownChunk,
      fakeQuoteOne,
      fakeQuoteTwo,
      c0.chunkId,
      c1.chunkId,
      c2.chunkId,
      contentFragment(c0),
      contentFragment(c1),
      contentFragment(c2),
    ]);
    expectNoLeaks(response.text, [unknownChunk, fakeQuoteOne, fakeQuoteTwo]);

    const repairedChunk = requireChunk(repairRequest.retrieval.chunks, 2);
    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [
      unknownChunk,
      fakeQuoteOne,
      fakeQuoteTwo,
      quoteForChunk(repairedChunk),
      contentFragment(repairedChunk),
    ]);
  }, 30_000);

  it("uses configured MAX_TICKETS with default fake provider when TOP_K is larger", async () => {
    await seedCorpus();
    const { app } = await bootApp({ config: testConfig({ TOP_K: "5", MAX_TICKETS: "3" }) });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(200);
    const body = generationResponseSchema.parse(response.body);
    expect(body).toEqual(response.body);
    expect(body.tickets).toHaveLength(3);
    expect(body.sources).toHaveLength(3);
    for (const ticket of body.tickets) {
      expect(ticket.title.startsWith("Implementar ")).toBe(true);
    }
    expect(body.meta).toEqual({
      promptVersion: "nucleo-rag-v1",
      model: CONFIGURED_MODEL,
      retrievedChunkCount: 5,
      repairAttempts: 0,
    });
  }, 30_000);
});

describe("POST /api/generations failure mapping", () => {
  it("returns 502 GENERATION_INVALID after persistent MAX_TICKETS overflow with exactly two LLM calls", async () => {
    await seedCorpus();
    expect(config.generation.maxTickets).toBe(3);
    const rawResponses: string[] = [];
    const scripted = createScriptedLlm((llmRequest) => {
      const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
      const raw = JSON.stringify({
        tickets: Array.from({ length: 4 }, (_value, index) =>
          makeTicket([citationFor(c0)], `over-limit-${index + 1}`),
        ),
      });
      rawResponses.push(raw);
      return raw;
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(502);
    expectStaticError(response, "GENERATION_INVALID", "Generation invalid");
    expectNoLeaks(response.text, [
      BRIEF_SENTINEL,
      RAW_RESPONSE_SENTINEL,
      AUTH_SENTINEL,
      IP_SENTINEL,
      QUERY_SENTINEL,
      "tickets",
      "sources",
    ]);
    expect(scripted.requests).toHaveLength(2);
    const repairRequest = requireRequest(scripted.requests, 1);
    const userMessage = repairRequest.messages[1]?.content ?? "";
    expect(JSON.parse(readBlock(userMessage, "PREVIOUS_RESPONSE_DATA"))).toBe(rawResponses[0]);
    const issuesBlock = readBlock(userMessage, "REPAIR_ISSUES_DATA");
    expect(JSON.parse(issuesBlock)).toEqual([{ code: "max_tickets_exceeded", path: "$.tickets" }]);
    expect(issuesBlock).not.toContain(RAW_RESPONSE_SENTINEL);

    const chunk = requireChunk(repairRequest.retrieval.chunks, 0);
    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [quoteForChunk(chunk), contentFragment(chunk)]);
  }, 30_000);

  it("returns 502 GENERATION_INVALID when JSON stays invalid across both attempts", async () => {
    await seedCorpus();
    const firstRaw = "{broken SENTINEL_BROKEN_FIRST_TICKET11";
    const secondRaw = ["```json", `{"tickets":[]} SENTINEL_BROKEN_SECOND_TICKET11`, "```"].join(
      "\n",
    );
    const scripted = createScriptedLlm((_llmRequest, callIndex) => {
      if (callIndex === 0) {
        return firstRaw;
      }
      if (callIndex === 1) {
        return secondRaw;
      }
      throw new Error("unexpected third LLM call");
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(502);
    expectStaticError(response, "GENERATION_INVALID", "Generation invalid");
    expectNoLeaks(response.text, [
      "SENTINEL_BROKEN_FIRST_TICKET11",
      "SENTINEL_BROKEN_SECOND_TICKET11",
      BRIEF_SENTINEL,
      "tickets",
      "sources",
    ]);
    expect(scripted.requests).toHaveLength(2);
    const repairRequest = requireRequest(scripted.requests, 1);
    const repairUser = repairRequest.messages[1]?.content ?? "";
    const issuesBlock = readBlock(repairUser, "REPAIR_ISSUES_DATA");
    expect(JSON.parse(issuesBlock)).toEqual([{ code: "invalid_json" }]);
    expect(issuesBlock).not.toContain("SENTINEL_BROKEN_FIRST_TICKET11");
    expect(issuesBlock).not.toContain("```");

    const chunk = requireChunk(repairRequest.retrieval.chunks, 0);
    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [
      "SENTINEL_BROKEN_FIRST_TICKET11",
      "SENTINEL_BROKEN_SECOND_TICKET11",
      quoteForChunk(chunk),
      contentFragment(chunk),
    ]);
  }, 30_000);

  it("returns 502 GENERATION_INVALID when schema stays invalid across both attempts", async () => {
    await seedCorpus();
    const badPriority = "SENTINEL_BAD_PRIORITY_FINAL_TICKET11";
    const unknownField = "SENTINEL_UNKNOWN_FINAL_TICKET11";
    const unknownValue = "SENTINEL_UNKNOWN_VALUE_FINAL_TICKET11";
    const rawResponses: string[] = [];
    const scripted = createScriptedLlm((llmRequest) => {
      const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
      const raw = JSON.stringify({
        tickets: [
          {
            ...makeTicket([citationFor(c0)], "schema-still-invalid"),
            priority: badPriority,
            [unknownField]: unknownValue,
          },
        ],
      });
      rawResponses.push(raw);
      return raw;
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(502);
    expectStaticError(response, "GENERATION_INVALID", "Generation invalid");
    expectNoLeaks(response.text, [
      badPriority,
      unknownField,
      unknownValue,
      RAW_RESPONSE_SENTINEL,
      BRIEF_SENTINEL,
      "tickets",
      "sources",
    ]);
    expect(scripted.requests).toHaveLength(2);
    const repairRequest = requireRequest(scripted.requests, 1);
    const repairUser = repairRequest.messages[1]?.content ?? "";
    expect(JSON.parse(readBlock(repairUser, "PREVIOUS_RESPONSE_DATA"))).toBe(rawResponses[0]);
    const issuesBlock = readBlock(repairUser, "REPAIR_ISSUES_DATA");
    const issues = JSON.parse(issuesBlock) as Array<Record<string, unknown>>;
    expect(issues).toEqual(
      expect.arrayContaining([
        { code: "invalid_value", path: "$.tickets[0].priority" },
        { code: "unrecognized_keys", path: "$.tickets[0]" },
      ]),
    );
    expectNoLeaks(issuesBlock, [
      badPriority,
      unknownField,
      unknownValue,
      RAW_RESPONSE_SENTINEL,
      "Invalid option",
      "Unrecognized key",
    ]);

    const chunk = requireChunk(repairRequest.retrieval.chunks, 0);
    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [
      badPriority,
      unknownField,
      unknownValue,
      quoteForChunk(chunk),
      contentFragment(chunk),
    ]);
  }, 30_000);

  it("returns 502 GENERATION_INVALID when citations stay fabricated across both attempts", async () => {
    await seedCorpus();
    const fakeQuote = "SENTINEL_FINAL_FAKE_QUOTE_TICKET11";
    const scripted = createScriptedLlm((llmRequest) => {
      const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
      return JSON.stringify({
        tickets: [
          makeTicket(
            [{ chunkId: c0.chunkId, quote: `${fakeQuote} not present` }],
            "citation-final",
          ),
        ],
      });
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(502);
    expectStaticError(response, "GENERATION_INVALID", "Generation invalid");
    expectNoLeaks(response.text, [
      fakeQuote,
      RAW_RESPONSE_SENTINEL,
      BRIEF_SENTINEL,
      "tickets",
      "sources",
    ]);
    expect(scripted.requests).toHaveLength(2);
    const repairRequest = requireRequest(scripted.requests, 1);
    const repairUser = repairRequest.messages[1]?.content ?? "";
    const issuesBlock = readBlock(repairUser, "REPAIR_ISSUES_DATA");
    expect(JSON.parse(issuesBlock)).toEqual([
      { code: "quote_not_substring", path: "$.tickets[0].citations[0]" },
    ]);
    expect(issuesBlock).not.toContain(fakeQuote);
    expect(issuesBlock).not.toContain(RAW_RESPONSE_SENTINEL);

    const chunk = requireChunk(repairRequest.retrieval.chunks, 0);
    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [fakeQuote, quoteForChunk(chunk), contentFragment(chunk)]);
  }, 30_000);

  it("maps a first-attempt LLM ProviderError to 502 PROVIDER_ERROR without a repair call", async () => {
    await seedCorpus();
    const scripted = createScriptedLlm(() => {
      throw new ProviderError("timeout");
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(502);
    expectStaticError(response, "PROVIDER_ERROR", "Provider error");
    expect(scripted.requests).toHaveLength(1);
    const chunk = requireChunk(requireRequest(scripted.requests, 0).retrieval.chunks, 0);
    expectNoLeaks(response.text, [
      BRIEF_SENTINEL,
      "ProviderError",
      "timeout",
      "stack",
      "tickets",
      "sources",
      quoteForChunk(chunk),
      contentFragment(chunk),
    ]);

    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [
      "ProviderError",
      "timeout",
      quoteForChunk(chunk),
      contentFragment(chunk),
    ]);
  }, 30_000);

  it("maps a ProviderError during the repair attempt to 502 PROVIDER_ERROR after two calls", async () => {
    await seedCorpus();
    const firstRaw = "{broken SENTINEL_FIRST_ATTEMPT_TICKET11";
    const scripted = createScriptedLlm((_llmRequest, callIndex) => {
      if (callIndex === 0) {
        return firstRaw;
      }
      throw new ProviderError("http_error");
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(502);
    expectStaticError(response, "PROVIDER_ERROR", "Provider error");
    expect(scripted.requests).toHaveLength(2);
    const repairRequest = requireRequest(scripted.requests, 1);
    expect(repairRequest.messages[1]?.content).toContain("<REPAIR_ISSUES_DATA>");
    const chunk = requireChunk(repairRequest.retrieval.chunks, 0);
    expectNoLeaks(response.text, [
      "SENTINEL_FIRST_ATTEMPT_TICKET11",
      BRIEF_SENTINEL,
      "ProviderError",
      "http_error",
      "stack",
      "tickets",
      "sources",
      quoteForChunk(chunk),
      contentFragment(chunk),
    ]);

    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [
      "SENTINEL_FIRST_ATTEMPT_TICKET11",
      "ProviderError",
      "http_error",
      quoteForChunk(chunk),
      contentFragment(chunk),
    ]);
  }, 30_000);

  it("maps an embeddings ProviderError to 502 PROVIDER_ERROR without calling the LLM", async () => {
    await seedCorpus();
    let queryCalls = 0;
    let documentCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(): Promise<readonly number[]> {
        queryCalls += 1;
        throw new ProviderError("invalid_vector");
      },
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        documentCalls += 1;
        throw new ProviderError("invalid_vector");
      },
    };
    const llm = new RecordingLlmProvider();
    const { app, lines } = await bootApp({ llmProvider: llm, embeddingsProvider });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(502);
    expectStaticError(response, "PROVIDER_ERROR", "Provider error");
    expectNoLeaks(response.text, [
      BRIEF_SENTINEL,
      "ProviderError",
      "invalid_vector",
      "stack",
      "tickets",
      "sources",
    ]);
    expect(queryCalls).toBe(1);
    expect(documentCalls).toBe(0);
    expect(llm.requests).toHaveLength(0);

    await waitForLogs(lines, 1);
    assertSafeLogs(lines, ["ProviderError", "invalid_vector"]);
  }, 30_000);

  it("returns 200 after replaceSource churn on 2000 chunks without losing HNSW retrieval", async () => {
    const source = "corpus/music-saas/hnsw-generation.md";
    await repository.replaceSource(source, largeChunkSet(source, "near", 2000, nearVector));
    await repository.replaceSource(source, largeChunkSet(source, "far", 2000, farVector));
    const scripted = createScriptedLlm((llmRequest) => {
      const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
      return JSON.stringify({ tickets: [makeTicket([citationFor(c0)], "hnsw-live")] });
    });
    const queryVector = nearVector(0);
    const embeddingsProvider: EmbeddingsProvider = {
      embedQuery: async () => queryVector,
      embedDocuments: async (texts) => texts.map(() => queryVector),
    };
    const { app, lines } = await bootApp({
      config: testConfig({ TOP_K: "5" }),
      llmProvider: scripted.llm,
      embeddingsProvider,
    });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(200);
    const body = generationResponseSchema.parse(response.body);
    expect(body).toEqual(response.body);
    expect(body.meta.retrievedChunkCount).toBe(5);
    expect(body.meta.repairAttempts).toBe(0);
    expect(scripted.requests).toHaveLength(1);
    expect(requireRequest(scripted.requests, 0).retrieval.chunks).toHaveLength(5);

    const chunk = requireChunk(requireRequest(scripted.requests, 0).retrieval.chunks, 0);
    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [quoteForChunk(chunk), contentFragment(chunk)]);
  }, 60_000);

  it.each(INVALID_VECTOR_VARIANTS)(
    "maps a $name vector from LocalEmbeddingsProvider to 502 PROVIDER_ERROR without calling the LLM",
    async ({ vector }) => {
      await seedCorpus();
      const rowsBefore = await snapshotChunkRows();
      const embeddingsProvider = new LocalEmbeddingsProvider({
        getRuntime: async () => ({ embed: async (texts) => texts.map(() => vector()) }),
      });
      const llm = new RecordingLlmProvider();
      const { app, lines } = await bootApp({ llmProvider: llm, embeddingsProvider });

      const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
      expect(response.status).toBe(502);
      expectStaticError(response, "PROVIDER_ERROR", "Provider error");
      expectNoLeaks(response.text, [
        BRIEF_SENTINEL,
        "ProviderError",
        "Prisma",
        "P2010",
        "RangeError",
        "Invalid embedding vector",
        "invalid_vector",
        "stack",
        "tickets",
        "sources",
      ]);
      expect(llm.requests).toHaveLength(0);
      expect(await snapshotChunkRows()).toEqual(rowsBefore);

      await waitForLogs(lines, 1);
      assertSafeLogs(lines, [
        "ProviderError",
        "P2010",
        "RangeError",
        "Invalid embedding vector",
        "invalid_vector",
      ]);
    },
    30_000,
  );

  it("returns 200 with one LLM call and valid citations for a normal LocalEmbeddingsProvider vector", async () => {
    await seedCorpus();
    const embeddingsProvider = new LocalEmbeddingsProvider({
      getRuntime: async () => ({ embed: async (texts) => texts.map(() => normalizedVector()) }),
    });
    const scripted = createScriptedLlm((llmRequest) => {
      const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
      return JSON.stringify({ tickets: [makeTicket([citationFor(c0)], "local-embeddings-ok")] });
    });
    const { app, lines } = await bootApp({ llmProvider: scripted.llm, embeddingsProvider });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(200);
    const body = generationResponseSchema.parse(response.body);
    expect(body).toEqual(response.body);
    expect(scripted.requests).toHaveLength(1);
    expect(body.meta.retrievedChunkCount).toBe(3);
    expect(body.tickets).toHaveLength(1);
    expect(body.sources).toHaveLength(1);

    const citedChunk = requireChunk(requireRequest(scripted.requests, 0).retrieval.chunks, 0);
    expect(body.tickets[0]?.citations).toEqual([citationFor(citedChunk)]);
    expect(body.sources).toEqual([sourceForChunk(citedChunk)]);

    await waitForLogs(lines, 1);
    assertSafeLogs(lines, [quoteForChunk(citedChunk), contentFragment(citedChunk)]);
  }, 30_000);

  it("returns 503 SERVICE_UNAVAILABLE without calling the LLM when retrieval finds no chunks", async () => {
    expect(await snapshotChunkRows()).toEqual([]);
    const llm = new RecordingLlmProvider();
    const embeddings = new RecordingEmbeddingsProvider();
    const { app, lines } = await bootApp({ llmProvider: llm, embeddingsProvider: embeddings });

    const response = await postGeneration(app, { brief: BRIEF_SENTINEL });
    expect(response.status).toBe(503);
    expectStaticError(response, "SERVICE_UNAVAILABLE", "Service unavailable");
    expectNoLeaks(response.text, [
      BRIEF_SENTINEL,
      "DocumentChunk",
      "Prisma",
      "postgresql://",
      "stack",
      "tickets",
      "sources",
    ]);
    expect(embeddings.queryCalls).toEqual([BRIEF_SENTINEL]);
    expect(llm.requests).toHaveLength(0);

    await waitForLogs(lines, 1);
    assertSafeLogs(lines, ["DocumentChunk", "Prisma"]);
  }, 30_000);

  it("does not persist Briefs or results and adds no rows or tables after success or failure", async () => {
    await seedCorpus();
    const rowsBefore = await snapshotChunkRows();
    const tablesBefore = await listPublicTables();

    const success = createScriptedLlm((llmRequest) => {
      const c0 = requireChunk(llmRequest.retrieval.chunks, 0);
      return JSON.stringify({ tickets: [makeTicket([citationFor(c0)], "no-persist-ok")] });
    });
    const successBoot = await bootApp({ llmProvider: success.llm });
    const successResponse = await postGeneration(successBoot.app, { brief: BRIEF_SENTINEL });
    expect(successResponse.status).toBe(200);
    expect(generationResponseSchema.parse(successResponse.body)).toEqual(successResponse.body);
    expect(await snapshotChunkRows()).toEqual(rowsBefore);
    expect(await listPublicTables()).toEqual(tablesBefore);

    const failure = createScriptedLlm(() => "{broken SENTINEL_PERSIST_FAILURE_TICKET11");
    const failureBoot = await bootApp({ llmProvider: failure.llm });
    const failureResponse = await postGeneration(failureBoot.app, { brief: BRIEF_SENTINEL });
    expect(failureResponse.status).toBe(502);
    expectStaticError(failureResponse, "GENERATION_INVALID", "Generation invalid");
    expectNoLeaks(failureResponse.text, ["SENTINEL_PERSIST_FAILURE_TICKET11", BRIEF_SENTINEL]);
    expect(await snapshotChunkRows()).toEqual(rowsBefore);
    expect(await listPublicTables()).toEqual(tablesBefore);

    const persistenceChunk = requireChunk(requireRequest(success.requests, 0).retrieval.chunks, 0);
    await waitForLogs(successBoot.lines, 1);
    await waitForLogs(failureBoot.lines, 1);
    assertSafeLogs(
      [...successBoot.lines, ...failureBoot.lines],
      [
        "SENTINEL_PERSIST_FAILURE_TICKET11",
        quoteForChunk(persistenceChunk),
        contentFragment(persistenceChunk),
      ],
    );
  }, 30_000);
});
