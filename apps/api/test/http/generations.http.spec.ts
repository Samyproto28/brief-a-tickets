import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { apiErrorSchema, type ApiError, type ApiErrorCode } from "@brief-a-tickets/contracts";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { parseConfig, type AppConfig } from "../../src/config/index.js";
import type { EmbeddingsProvider } from "../../src/embeddings/index.js";
import { JSON_BODY_LIMIT_BYTES } from "../../src/http/json-body.js";
import { ProviderError, type LlmProvider } from "../../src/llm/index.js";
import { createJsonLogger, type LogSink } from "../../src/logging/index.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:1/brief_a_tickets";
const QUERY_SENTINEL = "SENTINEL_QUERY_HTTP_TICKET11_9f3a";
const AUTH_SENTINEL = "SENTINEL_AUTH_HTTP_TICKET11_4c7d";
const IP_SENTINEL = "SENTINEL_IP_HTTP_TICKET11_2b8e";
const OVERSIZED_SENTINEL = "SENTINEL_OVERSIZED_HTTP_TICKET11_7e1a";
const BROKEN_JSON_SENTINEL = "SENTINEL_BROKEN_JSON_HTTP_TICKET11_5b2c";
const EXTRA_FIELD_SENTINEL = "SENTINEL_EXTRA_FIELD_HTTP_TICKET11_8d4e";
const PRIMITIVE_STRING_SENTINEL = "SENTINEL_PRIMITIVE_STRING_HTTP_TICKET11_3a9c";
const BRIEF_SENTINEL = "SENTINEL_BRIEF_HTTP_TICKET11 con longitud suficiente";
const FIXED_NOW = new Date("2026-12-29T12:00:00.000Z");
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
const FORBIDDEN_LOG_VALUES = [
  QUERY_SENTINEL,
  AUTH_SENTINEL,
  IP_SENTINEL,
  OVERSIZED_SENTINEL,
  BROKEN_JSON_SENTINEL,
  EXTRA_FIELD_SENTINEL,
  PRIMITIVE_STRING_SENTINEL,
  BRIEF_SENTINEL,
  "Bearer",
  "Authorization",
  "X-Forwarded-For",
  "postgresql://",
  "postgres://",
  "brief_a_tickets",
  "127.0.0.1",
  "::1",
  "::ffff:127.0.0.1",
] as const;

const apps: INestApplication[] = [];

function testConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    APP_ENV: "test",
    WEB_ORIGIN: "http://localhost:3000",
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DIRECT_URL: UNREACHABLE_DATABASE_URL,
    ...overrides,
  });
}

function createProviderSpies() {
  const counts = { llm: 0, embedQuery: 0, embedDocuments: 0 };
  const llmProvider: LlmProvider = {
    async generate(): Promise<never> {
      counts.llm += 1;
      throw new ProviderError("invalid_response");
    },
  };
  const embeddingsProvider: EmbeddingsProvider = {
    async embedQuery(): Promise<readonly number[]> {
      counts.embedQuery += 1;
      throw new ProviderError("invalid_vector");
    },
    async embedDocuments(): Promise<readonly (readonly number[])[]> {
      counts.embedDocuments += 1;
      throw new ProviderError("invalid_vector");
    },
  };
  return { llmProvider, embeddingsProvider, counts };
}

async function boot(options: {
  readonly config: AppConfig;
  readonly llmProvider?: LlmProvider;
  readonly embeddingsProvider?: EmbeddingsProvider;
}): Promise<{ readonly app: INestApplication; readonly lines: string[] }> {
  const lines: string[] = [];
  const sink: LogSink = {
    write(line) {
      lines.push(line);
    },
  };
  const app = await createApp(options.config, {
    llmProvider: options.llmProvider,
    embeddingsProvider: options.embeddingsProvider,
    logger: createJsonLogger({ sink, now: () => FIXED_NOW }),
  });
  apps.push(app);
  await app.init();
  return { app, lines };
}

function postGeneration(app: INestApplication, body: string | Record<string, unknown>) {
  return request(app.getHttpServer())
    .post(`/api/generations?probe=${QUERY_SENTINEL}`)
    .set("Authorization", `Bearer ${AUTH_SENTINEL}`)
    .set("X-Forwarded-For", IP_SENTINEL)
    .set("Content-Type", "application/json")
    .send(body);
}

function postGenerationWithoutBody(app: INestApplication) {
  return request(app.getHttpServer())
    .post(`/api/generations?probe=${QUERY_SENTINEL}`)
    .set("Authorization", `Bearer ${AUTH_SENTINEL}`)
    .set("X-Forwarded-For", IP_SENTINEL);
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

function assertSafeLogs(lines: readonly string[]): void {
  for (const line of lines) {
    expect(line.endsWith("\n")).toBe(true);
    expect(line.slice(0, -1)).not.toContain("\n");
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([...ALLOWED_LOG_KEYS]);
    expect(parsed).toMatchObject({
      timestamp: FIXED_NOW.toISOString(),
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
  for (const forbidden of FORBIDDEN_LOG_VALUES) {
    expect(serialized).not.toContain(forbidden);
  }
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("POST /api/generations HTTP boundaries", () => {
  it("returns static 503 GENERATION_DISABLED before parsing or calling providers when generation is off", async () => {
    const spies = createProviderSpies();
    const { app, lines } = await boot({
      config: testConfig({ GENERATION_ENABLED: "false" }),
      llmProvider: spies.llmProvider,
      embeddingsProvider: spies.embeddingsProvider,
    });
    const oversized = JSON.stringify({
      brief: `${OVERSIZED_SENTINEL}${"x".repeat(JSON_BODY_LIMIT_BYTES)}`,
    });
    const responses = [
      await postGeneration(app, { brief: BRIEF_SENTINEL }),
      await postGeneration(app, `{broken ${BROKEN_JSON_SENTINEL}`),
      await postGeneration(app, oversized),
      await postGeneration(app, { brief: "short" }),
    ];

    for (const response of responses) {
      expect(response.status).toBe(503);
      expectStaticError(response, "GENERATION_DISABLED", "Generation disabled");
      expectNoLeaks(response.text, [
        BRIEF_SENTINEL,
        QUERY_SENTINEL,
        BROKEN_JSON_SENTINEL,
        OVERSIZED_SENTINEL,
        "SyntaxError",
        "stack",
        "Payload too large",
      ]);
    }

    expect(spies.counts).toEqual({ llm: 0, embedQuery: 0, embedDocuments: 0 });
    await waitForLogs(lines, responses.length);
    assertSafeLogs(lines);
  });

  it("returns static 413 and 400 envelopes for invalid bodies without calling providers", async () => {
    const spies = createProviderSpies();
    const { app, lines } = await boot({
      config: testConfig({ GENERATION_ENABLED: "true" }),
      llmProvider: spies.llmProvider,
      embeddingsProvider: spies.embeddingsProvider,
    });
    const oversized = JSON.stringify({
      brief: `${OVERSIZED_SENTINEL}${"x".repeat(JSON_BODY_LIMIT_BYTES)}`,
    });
    const cases: ReadonlyArray<{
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
        forbidden: [OVERSIZED_SENTINEL, "SyntaxError", "stack", "entity.too.large"],
      },
      {
        body: `{broken ${BROKEN_JSON_SENTINEL}`,
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: [BROKEN_JSON_SENTINEL, "SyntaxError", "stack", "entity.parse.failed"],
      },
      {
        body: "",
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["SyntaxError", "stack", "Zod"],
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
        forbidden: ["y".repeat(50), "Zod", "too_big"],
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
        body: { brief: BRIEF_SENTINEL, extra: EXTRA_FIELD_SENTINEL },
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: [BRIEF_SENTINEL, EXTRA_FIELD_SENTINEL, "Zod", "unrecognized_keys"],
      },
      {
        body: { brief: 123 },
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["Zod", "invalid_type"],
      },
      {
        body: { brief: null },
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
      {
        body: "[]",
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["Zod"],
      },
      {
        body: `"${PRIMITIVE_STRING_SENTINEL}"`,
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: [PRIMITIVE_STRING_SENTINEL, "SyntaxError", "stack", "Zod"],
      },
      {
        body: "123",
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["123", "SyntaxError", "stack", "Zod"],
      },
      {
        body: "true",
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["true", "SyntaxError", "stack", "Zod"],
      },
      {
        body: "null",
        status: 400,
        code: "BAD_REQUEST",
        message: "Bad request",
        forbidden: ["null", "SyntaxError", "stack", "Zod"],
      },
    ];

    for (const testCase of cases) {
      const response = await postGeneration(app, testCase.body);
      expect(response.status).toBe(testCase.status);
      expectStaticError(response, testCase.code, testCase.message);
      expectNoLeaks(response.text, [
        ...testCase.forbidden,
        QUERY_SENTINEL,
        "postgresql://",
        "Prisma",
        "tickets",
        "sources",
      ]);
    }

    const noBodyResponse = await postGenerationWithoutBody(app);
    expect(noBodyResponse.status).toBe(400);
    expectStaticError(noBodyResponse, "BAD_REQUEST", "Bad request");
    expectNoLeaks(noBodyResponse.text, [
      QUERY_SENTINEL,
      AUTH_SENTINEL,
      IP_SENTINEL,
      BRIEF_SENTINEL,
      "SyntaxError",
      "stack",
      "Zod",
      "postgresql://",
      "Prisma",
      "tickets",
      "sources",
    ]);

    expect(spies.counts).toEqual({ llm: 0, embedQuery: 0, embedDocuments: 0 });
    await waitForLogs(lines, cases.length + 1);
    assertSafeLogs(lines);
  });
});
