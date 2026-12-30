import "reflect-metadata";
import { createServer } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { apiErrorSchema, type ApiError, type ApiErrorCode } from "@brief-a-tickets/contracts";
import type { NextFunction, Request, Response } from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, type CreateAppOptions } from "../../src/app.js";
import { ConfigValidationError, parseConfig, type AppConfig } from "../../src/config/index.js";
import { ProviderError, type EmbeddingsProvider } from "../../src/embeddings/index.js";
import { createJsonBodyErrorHandler, JSON_BODY_LIMIT_BYTES } from "../../src/http/json-body.js";
import { isAuthorizedBearer } from "../../src/ingestion/admin-auth.js";
import {
  ADMIN_RATE_LIMIT_MAX_REQUESTS,
  ADMIN_RATE_LIMIT_WINDOW_MS,
  FixedWindowRateLimiter,
} from "../../src/ingestion/admin-rate-limit.js";
import { createJsonLogger, type LogSink } from "../../src/logging/index.js";
import { listenApp, rawHttpRequest } from "../helpers/raw-http.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:1/brief_a_tickets";
const ADMIN_TOKEN = "SENTINEL_ADMIN_TOKEN_7a1b2c";
const OTHER_TOKEN = "SENTINEL_OTHER_TOKEN_4d5e6f";
const CLIENT_PATH_SENTINEL = "SENTINEL_CLIENT_PATH_8c9d";
const FORWARDED_IP_SENTINEL = "SENTINEL_FORWARDED_IP_2f3a";
const FIXED_NOW = new Date("2026-12-29T12:00:00.000Z");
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
const LOG_SECRETS = [
  ADMIN_TOKEN,
  OTHER_TOKEN,
  "Bearer",
  "Authorization",
  CLIENT_PATH_SENTINEL,
  FORWARDED_IP_SENTINEL,
  "127.0.0.1",
  "::1",
  "::ffff:127.0.0.1",
  "postgresql://",
  "corpus/music-saas",
] as const;

const apps: INestApplication[] = [];

function baseConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    APP_ENV: "test",
    WEB_ORIGIN: "http://localhost:3000",
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DIRECT_URL: UNREACHABLE_DATABASE_URL,
    ...overrides,
  });
}

function adminConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return baseConfig({
    ADMIN_INGEST_ENABLED: "true",
    ADMIN_INGEST_TOKEN: ADMIN_TOKEN,
    ...overrides,
  });
}

async function boot(
  config: AppConfig,
  options: Omit<CreateAppOptions, "logger"> = {},
): Promise<{ app: INestApplication; lines: string[] }> {
  const lines: string[] = [];
  const sink: LogSink = {
    write(line) {
      lines.push(line);
    },
  };
  const app = await createApp(config, {
    ...options,
    logger: createJsonLogger({ sink, now: () => FIXED_NOW }),
  });
  apps.push(app);
  await app.init();
  return { app, lines };
}

async function waitForLogLines(lines: string[], count: number): Promise<void> {
  await vi.waitFor(() => {
    expect(lines).toHaveLength(count);
  });
}

function assertSafeLogs(lines: string[], extraForbidden: readonly string[] = []): void {
  const serialized = lines.join("");
  for (const line of lines) {
    expect(line.endsWith("\n")).toBe(true);
    const parsed = JSON.parse(line) as Record<string, unknown>;
    for (const key of Object.keys(parsed)) {
      expect(ALLOWED_LOG_KEYS.has(key)).toBe(true);
    }
    expect(parsed.event).toBe("http_request");
  }
  for (const forbidden of [...LOG_SECRETS, ...extraForbidden]) {
    expect(serialized).not.toContain(forbidden);
  }
}

function assertStaticError(body: unknown, code: ApiErrorCode, message: string): ApiError {
  const parsed = apiErrorSchema.parse(body);
  expect(parsed).toEqual({ error: { code, message } });
  expect(parsed).toEqual(body);
  return parsed;
}

function expectNoLeaks(text: string, forbidden: readonly string[]): void {
  for (const value of forbidden) {
    expect(text).not.toContain(value);
  }
}

function getRetryAfter(headers: Record<string, string | undefined>): number {
  const header = headers["retry-after"];
  expect(typeof header).toBe("string");
  expect(header).toMatch(/^\d+$/);
  const seconds = Number(header);
  expect(Number.isSafeInteger(seconds)).toBe(true);
  expect(seconds).toBeGreaterThanOrEqual(1);
  return seconds;
}

function createResponseRecorder(): {
  response: Response;
  getStatus: () => number;
  getBody: () => unknown;
} {
  let statusCode = 0;
  let body: unknown;
  const response = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;
  return { response, getStatus: () => statusCode, getBody: () => body };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("feature gates", () => {
  it("returns 404 NOT_FOUND with admin disabled before parsing, rate limiting or auth", async () => {
    const { app, lines } = await boot(baseConfig({ ADMIN_INGEST_ENABLED: "false" }));
    const server = app.getHttpServer();
    const oversized = JSON.stringify({ payload: "x".repeat(JSON_BODY_LIMIT_BYTES) });
    const responses = [
      await request(server)
        .post("/api/admin/ingest")
        .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
        .set("Content-Type", "application/json")
        .send(oversized),
      await request(server)
        .post("/api/admin/ingest")
        .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
        .set("Content-Type", "application/json")
        .send("{broken SENTINEL_BODY_JSON"),
      await request(server)
        .post("/api/admin/ingest")
        .set("Content-Type", "application/json")
        .send("{}"),
      await request(server)
        .post("/API/ADMIN/INGEST/")
        .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
        .set("Content-Type", "application/json")
        .send("{}"),
      await request(server)
        .post("/api/admin/ingest/?probe=SENTINEL_QUERY")
        .set("Content-Type", "application/json")
        .send("{}"),
    ];
    for (let index = 0; index < 5; index += 1) {
      responses.push(await request(server).post("/api/admin/ingest").send({}));
    }

    expect(responses).toHaveLength(10);
    for (const response of responses) {
      expect(response.status).toBe(404);
      assertStaticError(response.body, "NOT_FOUND", "Not found");
      expectNoLeaks(response.text, [
        "SENTINEL_BODY_JSON",
        "SENTINEL_QUERY",
        "SyntaxError",
        "stack",
        "Payload too large",
        "Unauthorized",
        "Rate limited",
        ADMIN_TOKEN,
        FORWARDED_IP_SENTINEL,
      ]);
    }

    await waitForLogLines(lines, 10);
    assertSafeLogs(lines, ["SENTINEL_BODY_JSON", "SENTINEL_QUERY"]);
  });

  it("returns 503 GENERATION_DISABLED with generation off before parsing", async () => {
    const { app, lines } = await boot(baseConfig({ GENERATION_ENABLED: "false" }));
    const server = app.getHttpServer();
    const oversized = JSON.stringify({ payload: "x".repeat(JSON_BODY_LIMIT_BYTES) });
    const responses = [
      await request(server)
        .post("/api/generations")
        .set("Content-Type", "application/json")
        .send("{broken SENTINEL_GENERATION_BODY"),
      await request(server)
        .post("/api/generations")
        .set("Content-Type", "application/json")
        .send(oversized),
      await request(server)
        .post("/API/Generations/?probe=SENTINEL_GENERATION_QUERY")
        .set("Content-Type", "application/json")
        .send("{}"),
    ];

    for (const response of responses) {
      expect(response.status).toBe(503);
      assertStaticError(response.body, "GENERATION_DISABLED", "Generation disabled");
      expectNoLeaks(response.text, [
        "SENTINEL_GENERATION_BODY",
        "SENTINEL_GENERATION_QUERY",
        "SyntaxError",
        "stack",
        "Payload too large",
      ]);
    }

    await waitForLogLines(lines, 3);
    assertSafeLogs(lines, ["SENTINEL_GENERATION_BODY", "SENTINEL_GENERATION_QUERY"]);
  });
});

describe("JSON body boundary", () => {
  it("maps oversized bodies to 413 and broken or primitive JSON to 400 with static envelopes", async () => {
    let now = 1_000_000;
    const { app, lines } = await boot(adminConfig(), { now: () => now });
    const server = app.getHttpServer();

    now += ADMIN_RATE_LIMIT_WINDOW_MS;
    const oversized = JSON.stringify({
      payload: `SENTINEL_BODY_${"x".repeat(JSON_BODY_LIMIT_BYTES)}`,
    });
    const oversizedResponse = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("Content-Type", "application/json")
      .send(oversized);
    expect(oversizedResponse.status).toBe(413);
    assertStaticError(oversizedResponse.body, "PAYLOAD_TOO_LARGE", "Payload too large");
    expectNoLeaks(oversizedResponse.text, [
      "SENTINEL_BODY",
      "SyntaxError",
      "stack",
      "entity.too.large",
      " at ",
    ]);

    now += ADMIN_RATE_LIMIT_WINDOW_MS;
    const malformed = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("Content-Type", "application/json")
      .send("{broken SENTINEL_MALFORMED_BODY");
    expect(malformed.status).toBe(400);
    assertStaticError(malformed.body, "BAD_REQUEST", "Bad request");
    expectNoLeaks(malformed.text, [
      "SENTINEL_MALFORMED_BODY",
      "SyntaxError",
      "stack",
      "entity.parse.failed",
      " at ",
    ]);

    for (const primitive of ['"SENTINEL_PRIMITIVE_STRING"', "123", "true", "null"]) {
      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const response = await request(server)
        .post("/api/admin/ingest")
        .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
        .set("Content-Type", "application/json")
        .send(primitive);
      expect(response.status).toBe(400);
      assertStaticError(response.body, "BAD_REQUEST", "Bad request");
      expectNoLeaks(response.text, ["SENTINEL_PRIMITIVE_STRING", "SyntaxError", "stack", " at "]);
    }

    await waitForLogLines(lines, 6);
    assertSafeLogs(lines, [
      "SENTINEL_BODY",
      "SENTINEL_MALFORMED_BODY",
      "SENTINEL_PRIMITIVE_STRING",
    ]);
  });

  it("maps unknown handler errors to a static 500 INTERNAL_ERROR without leaking details", () => {
    const handler = createJsonBodyErrorHandler();
    const cases: readonly (readonly [unknown, number, ApiErrorCode, string])[] = [
      [
        Object.assign(new Error("SENTINEL_OVERSIZED Stack"), { type: "entity.too.large" }),
        413,
        "PAYLOAD_TOO_LARGE",
        "Payload too large",
      ],
      [
        Object.assign(new SyntaxError("SENTINEL_BROKEN_JSON"), { type: "entity.parse.failed" }),
        400,
        "BAD_REQUEST",
        "Bad request",
      ],
      [
        Object.assign(new SyntaxError("SENTINEL_BROKEN_SYNTAX"), { status: 400 }),
        400,
        "BAD_REQUEST",
        "Bad request",
      ],
      [
        Object.assign(new Error("SENTINEL_CHARSET"), {
          status: 415,
          type: "charset.unsupported",
        }),
        400,
        "BAD_REQUEST",
        "Bad request",
      ],
      [
        Object.assign(new Error("SENTINEL_ENCODING"), {
          statusCode: 415,
          type: "encoding.unsupported",
        }),
        400,
        "BAD_REQUEST",
        "Bad request",
      ],
      [
        Object.assign(new Error("SENTINEL_GZIP"), { status: 400 }),
        400,
        "BAD_REQUEST",
        "Bad request",
      ],
      [
        Object.assign(new Error("SENTINEL_OVERSIZED_STATUS"), { statusCode: 413 }),
        413,
        "PAYLOAD_TOO_LARGE",
        "Payload too large",
      ],
      [
        Object.assign(new Error("SENTINEL_UNKNOWN postgresql://secret"), { status: 500 }),
        500,
        "INTERNAL_ERROR",
        "Internal server error",
      ],
      ["SENTINEL_STRING_ERROR", 500, "INTERNAL_ERROR", "Internal server error"],
    ];

    for (const [error, expectedStatus, code, message] of cases) {
      const recorder = createResponseRecorder();
      handler(error, {} as Request, recorder.response, vi.fn() as unknown as NextFunction);
      expect(recorder.getStatus()).toBe(expectedStatus);
      expect(assertStaticError(recorder.getBody(), code, message)).toEqual({
        error: { code, message },
      });
      expect(JSON.stringify(recorder.getBody())).not.toContain("SENTINEL");
    }
  });
});

describe("admin rate limiting", () => {
  it("rate limits valid-token requests, ignores X-Forwarded-For and resets with the injected clock", async () => {
    let now = 1_000_000;
    const { app, lines } = await boot(adminConfig(), { now: () => now });
    const server = app.getHttpServer();

    for (let index = 0; index < 5; index += 1) {
      const response = await request(server)
        .post("/api/admin/ingest")
        .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
        .set("X-Forwarded-For", `203.0.113.${index + 1}`)
        .set("Content-Type", "application/json")
        .send("{broken SENTINEL_BURST");
      expect(response.status).toBe(400);
      assertStaticError(response.body, "BAD_REQUEST", "Bad request");
    }

    const denied = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("X-Forwarded-For", "198.51.100.200")
      .set("Content-Type", "application/json")
      .send("{broken SENTINEL_DENIED");
    expect(denied.status).toBe(429);
    assertStaticError(denied.body, "RATE_LIMITED", "Rate limited");
    expect(getRetryAfter(denied.headers)).toBe(60);
    expectNoLeaks(denied.text, [
      ADMIN_TOKEN,
      "198.51.100.200",
      "203.0.113",
      "192.0.2",
      "Bearer",
      "SENTINEL_DENIED",
    ]);

    now += 15_000;
    const partial = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("Content-Type", "application/json")
      .send("{broken SENTINEL_PARTIAL");
    expect(partial.status).toBe(429);
    expect(getRetryAfter(partial.headers)).toBe(45);
    expectNoLeaks(partial.text, [ADMIN_TOKEN, "Bearer"]);

    now += 45_000;
    for (let index = 0; index < 5; index += 1) {
      const response = await request(server)
        .post("/api/admin/ingest")
        .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
        .set("Content-Type", "application/json")
        .send("{broken SENTINEL_RESET");
      expect(response.status).toBe(400);
      assertStaticError(response.body, "BAD_REQUEST", "Bad request");
    }
    const deniedAgain = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("Content-Type", "application/json")
      .send("{broken SENTINEL_DENIED_AGAIN");
    expect(deniedAgain.status).toBe(429);
    assertStaticError(deniedAgain.body, "RATE_LIMITED", "Rate limited");
    expect(getRetryAfter(deniedAgain.headers)).toBe(60);

    await waitForLogLines(lines, 13);
    assertSafeLogs(lines, [
      "203.0.113",
      "198.51.100",
      "192.0.2",
      "SENTINEL_BURST",
      "SENTINEL_DENIED",
      "SENTINEL_PARTIAL",
      "SENTINEL_RESET",
    ]);
  });

  it("rate limits oversized bodies after auth with 5 parser 413 responses then 429", async () => {
    const { app, lines } = await boot(adminConfig(), { now: () => 1_000_000 });
    const server = app.getHttpServer();
    const oversized = JSON.stringify({ payload: "x".repeat(JSON_BODY_LIMIT_BYTES) });

    for (let index = 0; index < 5; index += 1) {
      const response = await request(server)
        .post("/api/admin/ingest")
        .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
        .set("Content-Type", "application/json")
        .send(oversized);
      expect(response.status).toBe(413);
      assertStaticError(response.body, "PAYLOAD_TOO_LARGE", "Payload too large");
    }
    const denied = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("Content-Type", "application/json")
      .send(oversized);
    expect(denied.status).toBe(429);
    assertStaticError(denied.body, "RATE_LIMITED", "Rate limited");
    expect(getRetryAfter(denied.headers)).toBe(60);
    expectNoLeaks(denied.text, [ADMIN_TOKEN, "Bearer"]);

    await waitForLogLines(lines, 6);
    assertSafeLogs(lines, [ADMIN_TOKEN, "Bearer"]);
  });

  it("consumes quota for missing and invalid tokens and returns 429 after five attempts", async () => {
    let now = 1_000_000;
    const { app, lines } = await boot(adminConfig(), { now: () => now });
    const server = app.getHttpServer();
    const cases: readonly {
      readonly authorization?: string;
      readonly sentinel: string;
    }[] = [
      { sentinel: "SENTINEL_N4_MISSING_TOKEN" },
      { authorization: `Bearer ${OTHER_TOKEN}`, sentinel: "SENTINEL_N4_INVALID_TOKEN" },
    ];

    for (const testCase of cases) {
      for (let index = 0; index < 5; index += 1) {
        const req = request(server)
          .post("/api/admin/ingest")
          .set("Content-Type", "application/json")
          .send(`{broken ${testCase.sentinel}`);
        if (testCase.authorization !== undefined) {
          req.set("Authorization", testCase.authorization);
        }
        const response = await req;
        expect(response.status).toBe(401);
        assertStaticError(response.body, "UNAUTHORIZED", "Unauthorized");
        expectNoLeaks(response.text, [
          ADMIN_TOKEN,
          OTHER_TOKEN,
          testCase.sentinel,
          "Bearer",
          "stack",
        ]);
      }

      const deniedReq = request(server)
        .post("/api/admin/ingest")
        .set("Content-Type", "application/json")
        .send(`{broken ${testCase.sentinel}`);
      if (testCase.authorization !== undefined) {
        deniedReq.set("Authorization", testCase.authorization);
      }
      const denied = await deniedReq;
      expect(denied.status).toBe(429);
      assertStaticError(denied.body, "RATE_LIMITED", "Rate limited");
      expect(getRetryAfter(denied.headers)).toBe(60);
      expectNoLeaks(denied.text, [ADMIN_TOKEN, OTHER_TOKEN, testCase.sentinel, "Bearer"]);

      now += ADMIN_RATE_LIMIT_WINDOW_MS;
    }

    const afterReset = await request(server)
      .post("/api/admin/ingest")
      .set("Content-Type", "application/json")
      .send("{broken SENTINEL_N4_MISSING_RESET");
    expect(afterReset.status).toBe(401);
    assertStaticError(afterReset.body, "UNAUTHORIZED", "Unauthorized");

    await waitForLogLines(lines, 13);
    assertSafeLogs(lines, [
      "SENTINEL_N4_MISSING_TOKEN",
      "SENTINEL_N4_INVALID_TOKEN",
      "SENTINEL_N4_MISSING_RESET",
    ]);
  });

  it("rejects invalid tokens with malformed or oversized bodies before the parser and enforces bursts after reset", async () => {
    let now = 1_000_000;
    const { app, lines } = await boot(adminConfig(), { now: () => now });
    const server = app.getHttpServer();
    const oversized = JSON.stringify({ payload: "x".repeat(JSON_BODY_LIMIT_BYTES) });
    const unauthorizedCases: readonly (() => request.Test)[] = [
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Content-Type", "application/json")
          .send("{broken SENTINEL_N4_UNAUTH_MALFORMED"),
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Content-Type", "application/json")
          .send(oversized),
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Authorization", `Bearer ${OTHER_TOKEN}`)
          .set("Content-Type", "application/json")
          .send("{broken SENTINEL_N4_INVALID_MALFORMED"),
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Authorization", `Bearer ${OTHER_TOKEN}`)
          .set("Content-Type", "application/json")
          .send(oversized),
      () =>
        request(server)
          .post("/API/ADMIN/INGEST/")
          .set("Content-Type", "text/plain")
          .send("x".repeat(JSON_BODY_LIMIT_BYTES + 10)),
    ];

    for (const send of unauthorizedCases) {
      const response = await send();
      expect(response.status).toBe(401);
      assertStaticError(response.body, "UNAUTHORIZED", "Unauthorized");
      expectNoLeaks(response.text, [
        ADMIN_TOKEN,
        OTHER_TOKEN,
        "SENTINEL_N4_UNAUTH_MALFORMED",
        "SENTINEL_N4_INVALID_MALFORMED",
        "Payload too large",
        "Bad request",
        "Bearer",
        "SyntaxError",
        "stack",
      ]);
    }

    const validAfterInvalid = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("Content-Type", "application/json")
      .send("{broken SENTINEL_N4_VALID_AFTER_INVALID");
    expect(validAfterInvalid.status).toBe(429);
    assertStaticError(validAfterInvalid.body, "RATE_LIMITED", "Rate limited");
    expect(getRetryAfter(validAfterInvalid.headers)).toBe(60);
    expectNoLeaks(validAfterInvalid.text, [
      ADMIN_TOKEN,
      "Bearer",
      "SENTINEL_N4_VALID_AFTER_INVALID",
      "stack",
    ]);

    now += ADMIN_RATE_LIMIT_WINDOW_MS;
    for (let index = 0; index < 5; index += 1) {
      const response = await request(server)
        .post("/api/admin/ingest")
        .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
        .set("Content-Type", "application/json")
        .send("{broken SENTINEL_N4_MALFORMED_BURST");
      expect(response.status).toBe(400);
      assertStaticError(response.body, "BAD_REQUEST", "Bad request");
    }
    const malformedDenied = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("Content-Type", "application/json")
      .send("{broken SENTINEL_N4_MALFORMED_DENIED");
    expect(malformedDenied.status).toBe(429);
    assertStaticError(malformedDenied.body, "RATE_LIMITED", "Rate limited");
    expect(getRetryAfter(malformedDenied.headers)).toBe(60);

    now += ADMIN_RATE_LIMIT_WINDOW_MS;
    for (let index = 0; index < 5; index += 1) {
      const response = await request(server)
        .post("/api/admin/ingest")
        .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
        .set("Content-Type", "application/json")
        .send(oversized);
      expect(response.status).toBe(413);
      assertStaticError(response.body, "PAYLOAD_TOO_LARGE", "Payload too large");
    }
    const oversizedDenied = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("Content-Type", "application/json")
      .send(oversized);
    expect(oversizedDenied.status).toBe(429);
    assertStaticError(oversizedDenied.body, "RATE_LIMITED", "Rate limited");
    expect(getRetryAfter(oversizedDenied.headers)).toBe(60);

    await waitForLogLines(lines, 18);
    assertSafeLogs(lines, [
      "SENTINEL_N4_UNAUTH_MALFORMED",
      "SENTINEL_N4_INVALID_MALFORMED",
      "SENTINEL_N4_VALID_AFTER_INVALID",
      "SENTINEL_N4_MALFORMED_BURST",
      "SENTINEL_N4_MALFORMED_DENIED",
    ]);
  });

  it("gives each key a five-request window and resets it after sixty seconds", () => {
    expect(ADMIN_RATE_LIMIT_MAX_REQUESTS).toBe(5);
    expect(ADMIN_RATE_LIMIT_WINDOW_MS).toBe(60_000);
    let now = 1_000_000;
    const limiter = new FixedWindowRateLimiter(() => now);

    for (let index = 0; index < 5; index += 1) {
      expect(limiter.consume("client")).toEqual({ allowed: true });
    }
    const denied = limiter.consume("client");
    expect(denied.allowed).toBe(false);
    if (denied.allowed) {
      throw new Error("Expected the sixth request to be denied");
    }
    expect(denied.retryAfterSeconds).toBe(60);
    expect(Number.isSafeInteger(denied.retryAfterSeconds)).toBe(true);
    expect(denied.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    expect(limiter.consume("other-client")).toEqual({ allowed: true });

    now += 59_999;
    expect(limiter.consume("client")).toEqual({ allowed: false, retryAfterSeconds: 1 });

    now += 1;
    expect(limiter.consume("client")).toEqual({ allowed: true });
    for (let index = 0; index < 4; index += 1) {
      expect(limiter.consume("client")).toEqual({ allowed: true });
    }
    expect(limiter.consume("client")).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });

  it("handles partial windows, clock rollback and non-finite clocks without negative or NaN Retry-After", () => {
    let now = 5_000;
    const limiter = new FixedWindowRateLimiter(() => now);
    for (let index = 0; index < 5; index += 1) {
      expect(limiter.consume("a")).toEqual({ allowed: true });
    }

    now += 15_000;
    const partial = limiter.consume("a");
    expect(partial.allowed).toBe(false);
    if (partial.allowed) {
      throw new Error("Expected partial window request to be denied");
    }
    expect(partial.retryAfterSeconds).toBe(45);
    expect(Number.isSafeInteger(partial.retryAfterSeconds)).toBe(true);

    now = 4_000;
    expect(limiter.consume("a")).toEqual({ allowed: true });
    for (let index = 0; index < 4; index += 1) {
      expect(limiter.consume("a")).toEqual({ allowed: true });
    }
    now += 59_500;
    const almostReset = limiter.consume("a");
    expect(almostReset.allowed).toBe(false);
    if (almostReset.allowed) {
      throw new Error("Expected request before reset to be denied");
    }
    expect(almostReset.retryAfterSeconds).toBe(1);
    expect(Number.isSafeInteger(almostReset.retryAfterSeconds)).toBe(true);

    const nanLimiter = new FixedWindowRateLimiter(() => Number.NaN);
    for (let index = 0; index < 5; index += 1) {
      expect(nanLimiter.consume("x")).toEqual({ allowed: true });
    }
    const nanDenied = nanLimiter.consume("x");
    expect(nanDenied.allowed).toBe(false);
    if (nanDenied.allowed) {
      throw new Error("Expected non-finite clock request to be denied");
    }
    expect(Number.isFinite(nanDenied.retryAfterSeconds)).toBe(true);
    expect(Number.isSafeInteger(nanDenied.retryAfterSeconds)).toBe(true);
    expect(nanDenied.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });
});

describe("admin bearer authentication", () => {
  it("returns static 401 UNAUTHORIZED for missing, wrong and malformed tokens", async () => {
    let now = 0;
    const { app, lines } = await boot(adminConfig(), { now: () => now });
    const server = app.getHttpServer();
    const malformedHeaders: readonly (string | undefined)[] = [
      undefined,
      `Basic ${OTHER_TOKEN}`,
      `Bearer ${OTHER_TOKEN}`,
      `bearer ${ADMIN_TOKEN}`,
      `Bearer  ${ADMIN_TOKEN}`,
      `Bearer ${ADMIN_TOKEN} extra`,
      `Bearer ${ADMIN_TOKEN.slice(0, -1)}0`,
    ];

    for (const authorization of malformedHeaders) {
      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const req = request(server)
        .post("/api/admin/ingest")
        .set("X-Forwarded-For", FORWARDED_IP_SENTINEL)
        .send({ source: CLIENT_PATH_SENTINEL });
      if (authorization !== undefined) {
        req.set("Authorization", authorization);
      }
      const response = await req;
      expect(response.status).toBe(401);
      assertStaticError(response.body, "UNAUTHORIZED", "Unauthorized");
      expectNoLeaks(response.text, [
        ADMIN_TOKEN,
        OTHER_TOKEN,
        CLIENT_PATH_SENTINEL,
        FORWARDED_IP_SENTINEL,
        "Bearer",
        "stack",
      ]);
    }

    await waitForLogLines(lines, malformedHeaders.length);
    assertSafeLogs(lines, [CLIENT_PATH_SENTINEL]);
  });

  it("accepts only an exact Bearer token and rejects malformed variants", () => {
    const token = "SENTINEL_BEARER_TOKEN_4c5d6e";
    const sameLengthWrong = `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`;
    expect(isAuthorizedBearer(`Bearer ${token}`, token)).toBe(true);

    const rejectedHeaders: readonly (string | undefined)[] = [
      undefined,
      "",
      "Bearer",
      "Bearer ",
      `bearer ${token}`,
      `BASIC ${token}`,
      `Basic ${token}`,
      `Token ${token}`,
      "Bearer wrong-token",
      `Bearer ${sameLengthWrong}`,
      `Bearer ${token.slice(0, -1)}`,
      `Bearer ${token}x`,
      `Bearer ${token} extra`,
      `Bearer  ${token}`,
      ` Bearer ${token}`,
      `Bearer ${token} `,
      `Bearer\t${token}`,
    ];
    for (const header of rejectedHeaders) {
      expect(isAuthorizedBearer(header, token)).toBe(false);
    }
  });

  it("fails closed when the expected token is missing, empty or contains whitespace", () => {
    const token = "SENTINEL_BEARER_TOKEN_7f8a9b";
    expect(isAuthorizedBearer(`Bearer ${token}`, undefined)).toBe(false);
    expect(isAuthorizedBearer(`Bearer ${token}`, "")).toBe(false);
    expect(isAuthorizedBearer(`Bearer ${token}`, "   ")).toBe(false);
    expect(isAuthorizedBearer(`Bearer ${token}`, ` ${token}`)).toBe(false);
    expect(isAuthorizedBearer(`Bearer ${token}`, `${token} `)).toBe(false);
    expect(isAuthorizedBearer("Bearer ", undefined)).toBe(false);
  });
});

describe("admin configuration validation", () => {
  it("fails startup when admin is enabled in production without leaking the token", () => {
    const tokenSentinel = "SENTINEL_ADMIN_TOKEN_PRODUCTION_6b9d";
    let caught: unknown;
    try {
      parseConfig({
        APP_ENV: "production",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
        ADMIN_INGEST_ENABLED: "true",
        ADMIN_INGEST_TOKEN: tokenSentinel,
        WEB_ORIGIN: "http://localhost:3000",
        DATABASE_URL: UNREACHABLE_DATABASE_URL,
        DIRECT_URL: UNREACHABLE_DATABASE_URL,
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConfigValidationError);
    const configError = caught as ConfigValidationError;
    expect(configError.issues.map((issue) => issue.path)).toContain("ADMIN_INGEST_ENABLED");
    const serialized = `${configError.message}\n${JSON.stringify(configError.issues)}\n${String(configError)}`;
    expect(serialized).not.toContain(tokenSentinel);
  });

  it("requires a non-blank admin token when admin ingest is enabled", () => {
    for (const token of [undefined, "", "   "]) {
      let caught: unknown;
      try {
        parseConfig({
          APP_ENV: "test",
          ADMIN_INGEST_ENABLED: "true",
          ...(token === undefined ? {} : { ADMIN_INGEST_TOKEN: token }),
          WEB_ORIGIN: "http://localhost:3000",
          DATABASE_URL: UNREACHABLE_DATABASE_URL,
          DIRECT_URL: UNREACHABLE_DATABASE_URL,
        });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(ConfigValidationError);
      const configError = caught as ConfigValidationError;
      expect(configError.issues.map((issue) => issue.path)).toContain("ADMIN_INGEST_TOKEN");
      if (token !== undefined && token.trim().length > 0) {
        expect(JSON.stringify(configError.issues)).not.toContain(token);
      }
    }
  });
});

describe("admin body limit independent of content type", () => {
  it("limits oversized JSON, non-JSON and missing content-type bodies without running ingestion and still accepts valid JSON", async () => {
    let now = 1_000_000;
    let embedCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(): Promise<readonly number[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
    };
    const { app, lines } = await boot(adminConfig(), {
      now: () => now,
      embeddingsProvider,
    });
    const server = app.getHttpServer();
    const oversizedText = `SENTINEL_F6_OVERSIZED_${"x".repeat(JSON_BODY_LIMIT_BYTES)}`;
    const oversizedJson = JSON.stringify({ payload: oversizedText });

    const cases: readonly (() => request.Test)[] = [
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
          .set("Content-Type", "application/json")
          .send(oversizedJson),
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
          .set("Content-Type", "text/plain")
          .send(oversizedText),
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
          .set("Content-Type", "application/octet-stream")
          .send(Buffer.from(oversizedText)),
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
          .send(Buffer.from(oversizedText)),
    ];

    for (const send of cases) {
      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const response = await send();
      expect(response.status).toBe(413);
      assertStaticError(response.body, "PAYLOAD_TOO_LARGE", "Payload too large");
      expectNoLeaks(response.text, [
        "SENTINEL_F6_OVERSIZED",
        "SyntaxError",
        "stack",
        "entity.too.large",
        " at ",
      ]);
    }
    expect(embedCalls).toBe(0);

    now += ADMIN_RATE_LIMIT_WINDOW_MS;
    const valid = await request(server)
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("Content-Type", "application/json")
      .send({ source: "/ignored" });
    expect(valid.status).toBe(502);
    assertStaticError(valid.body, "PROVIDER_ERROR", "Provider error");
    expect(embedCalls).toBe(1);

    await waitForLogLines(lines, 5);
    assertSafeLogs(lines, ["SENTINEL_F6_OVERSIZED"]);
  });

  it("rejects oversized and malformed raw bodies for obs-text JSON content types without running ingestion", async () => {
    let now = 1_000_000;
    let embedCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(): Promise<readonly number[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
    };
    const { app, lines } = await boot(adminConfig(), {
      now: () => now,
      embeddingsProvider,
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
      assertStaticError(
        JSON.parse(oversized.body) as unknown,
        "PAYLOAD_TOO_LARGE",
        "Payload too large",
      );
      expectNoLeaks(oversized.body, [
        "SENTINEL_N3_OVERSIZED",
        "SyntaxError",
        "stack",
        "entity.too.large",
        " at ",
      ]);

      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const malformed = await rawHttpRequest(port, {
        headers: [
          ["Authorization", `Bearer ${ADMIN_TOKEN}`],
          ["Content-Type", contentType],
        ],
        body: malformedBody,
      });
      expect(malformed.status).toBe(400);
      assertStaticError(JSON.parse(malformed.body) as unknown, "BAD_REQUEST", "Bad request");
      expectNoLeaks(malformed.body, [
        "SENTINEL_N3_MALFORMED",
        "SyntaxError",
        "stack",
        "entity.parse.failed",
        " at ",
      ]);
    }
    expect(embedCalls).toBe(0);

    await waitForLogLines(lines, contentTypes.length * 2);
    assertSafeLogs(lines, ["SENTINEL_N3_OVERSIZED", "SENTINEL_N3_MALFORMED"]);
  }, 30_000);

  it("rejects unsupported or masked obs-text charsets with static 400 while accepting valid obs-text headers", async () => {
    let now = 1_000_000;
    let embedCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(): Promise<readonly number[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
    };
    const { app, lines } = await boot(adminConfig(), {
      now: () => now,
      embeddingsProvider,
    });
    const port = await listenApp(app);
    const invalidObsTextHeaders = [
      "application/json\u00a0; charset=utf-foo",
      "application/json\u00a0; charset=utf-16",
      'application/json\u00a0; foo="a; charset=utf-8"; charset=latin1',
    ];
    const canonicalHeaders = [
      "application/json; charset=utf-foo",
      "application/json; charset=utf-16",
      'application/json; foo="a; charset=utf-8"; charset=latin1',
    ];
    const positiveObsTextHeaders = [
      "application/json\u00a0",
      "application/json\u00a0; charset=utf-8",
      'application/json\u00a0; foo="a; charset=utf-8"',
    ];
    const send = (contentType: string, body: string) => {
      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      return rawHttpRequest(port, {
        headers: [
          ["Authorization", `Bearer ${ADMIN_TOKEN}`],
          ["Content-Type", contentType],
        ],
        body,
      });
    };

    for (const contentType of [...invalidObsTextHeaders, ...canonicalHeaders]) {
      const response = await send(contentType, "{}");
      expect(response.status).toBe(400);
      assertStaticError(JSON.parse(response.body) as unknown, "BAD_REQUEST", "Bad request");
      expect(embedCalls).toBe(0);
      expectNoLeaks(response.body, [
        "charset",
        "utf-foo",
        "utf-16",
        "latin1",
        "utf-8",
        "foo",
        "SyntaxError",
        "stack",
        " at ",
      ]);
    }

    for (const contentType of positiveObsTextHeaders) {
      const callsBefore = embedCalls;
      const response = await send(contentType, "{}");
      expect(response.status).toBe(502);
      assertStaticError(JSON.parse(response.body) as unknown, "PROVIDER_ERROR", "Provider error");
      expect(embedCalls).toBe(callsBefore + 1);
      expectNoLeaks(response.body, [
        "charset",
        "utf-8",
        "foo",
        "ProviderError",
        "invalid_vector",
        "stack",
        " at ",
      ]);
    }

    const callsBeforeOversized = embedCalls;
    const oversized = await send(
      "application/json\u00a0; charset=utf-foo",
      JSON.stringify({
        payload: `SENTINEL_R32_OVERSIZED_${"x".repeat(JSON_BODY_LIMIT_BYTES)}`,
      }),
    );
    expect(oversized.status).toBe(413);
    assertStaticError(
      JSON.parse(oversized.body) as unknown,
      "PAYLOAD_TOO_LARGE",
      "Payload too large",
    );
    expect(embedCalls).toBe(callsBeforeOversized);
    expectNoLeaks(oversized.body, [
      "SENTINEL_R32_OVERSIZED",
      "charset",
      "utf-foo",
      "SyntaxError",
      "stack",
      "entity.too.large",
      " at ",
    ]);

    await waitForLogLines(
      lines,
      invalidObsTextHeaders.length + canonicalHeaders.length + positiveObsTextHeaders.length + 1,
    );
    assertSafeLogs(lines, [
      "charset",
      "utf-foo",
      "utf-16",
      "latin1",
      "utf-8",
      "SENTINEL_R32_OVERSIZED",
      "ProviderError",
      "invalid_vector",
      "entity.too.large",
      "SyntaxError",
      "stack",
      " at ",
    ]);
  }, 30_000);
});

describe("unframed JSON content-type validation", () => {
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
  const validUnframedContentTypes = [
    "application/json",
    "application/json\u00a0; charset=utf-8",
    'application/json\u00a0; foo="a; charset=utf-8"',
  ];
  const forbiddenHeaderLeaks = [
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

  it("rejects unframed, Content-Length 0 and bodied invalid canonical and obs-text charsets with static 400 and no embeddings", async () => {
    let now = 1_000_000;
    let embedCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(): Promise<readonly number[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
    };
    const { app, lines } = await boot(adminConfig(), {
      now: () => now,
      embeddingsProvider,
    });
    const port = await listenApp(app);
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
        assertStaticError(JSON.parse(response.body) as unknown, "BAD_REQUEST", "Bad request");
        expectNoLeaks(response.body, forbiddenHeaderLeaks);
        expect(embedCalls).toBe(0);
        requests += 1;
      }
    }

    await waitForLogLines(lines, requests);
    assertSafeLogs(lines, forbiddenHeaderLeaks);
  }, 60_000);

  it("accepts unframed valid canonical and obs-text content types and reaches ingestion", async () => {
    let now = 1_000_000;
    let embedCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(): Promise<readonly number[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
    };
    const { app, lines } = await boot(adminConfig(), {
      now: () => now,
      embeddingsProvider,
    });
    const port = await listenApp(app);

    for (const contentType of validUnframedContentTypes) {
      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const callsBefore = embedCalls;
      const response = await rawHttpRequest(port, {
        headers: [
          ["Authorization", `Bearer ${ADMIN_TOKEN}`],
          ["Content-Type", contentType],
        ],
        omitContentLength: true,
      });
      expect(response.status).toBe(502);
      assertStaticError(JSON.parse(response.body) as unknown, "PROVIDER_ERROR", "Provider error");
      expect(embedCalls).toBe(callsBefore + 1);
      expectNoLeaks(response.body, [
        "ProviderError",
        "invalid_vector",
        "charset",
        "utf-8",
        "foo",
        "stack",
      ]);
    }

    await waitForLogLines(lines, validUnframedContentTypes.length);
    assertSafeLogs(lines, ["ProviderError", "invalid_vector", "charset", "utf-8", "foo"]);
  }, 30_000);
});

describe("unframed Content-Encoding validation", () => {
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
  const forbiddenHeaderLeaks = [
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

  it("rejects non-identity Content-Encoding across content types and framing modes with static 400 and no embeddings", async () => {
    let now = 1_000_000;
    let embedCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(): Promise<readonly number[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
    };
    const { app, lines } = await boot(adminConfig(), {
      now: () => now,
      embeddingsProvider,
    });
    const port = await listenApp(app);
    let requests = 0;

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
          assertStaticError(JSON.parse(response.body) as unknown, "BAD_REQUEST", "Bad request");
          expectNoLeaks(response.body, forbiddenHeaderLeaks);
          expect(embedCalls, label).toBe(0);
          requests += 1;
        }
      }
    }

    expect(requests).toBe(nonIdentityEncodings.length * contentTypes.length * encodingModes.length);
    await waitForLogLines(lines, requests);
    assertSafeLogs(lines, forbiddenHeaderLeaks);
  }, 120_000);

  it("accepts unframed absent, empty and identity Content-Encoding and keeps charset validation", async () => {
    let now = 1_000_000;
    let embedCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      async embedQuery(): Promise<readonly number[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        embedCalls += 1;
        throw new ProviderError("invalid_vector");
      },
    };
    const { app, lines } = await boot(adminConfig(), {
      now: () => now,
      embeddingsProvider,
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

    for (const encodingCase of encodingCases) {
      for (const contentType of validContentTypes) {
        now += ADMIN_RATE_LIMIT_WINDOW_MS;
        const callsBefore = embedCalls;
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
        expect(response.status, label).toBe(502);
        assertStaticError(JSON.parse(response.body) as unknown, "PROVIDER_ERROR", "Provider error");
        expect(embedCalls, label).toBe(callsBefore + 1);
        expectNoLeaks(response.body, [
          "ProviderError",
          "invalid_vector",
          "encoding",
          "identity",
          "charset",
          "utf-8",
          "stack",
        ]);
        requests += 1;
      }
    }

    now += ADMIN_RATE_LIMIT_WINDOW_MS;
    const callsBeforeInvalidCharset = embedCalls;
    const invalidCharset = await rawHttpRequest(port, {
      headers: [
        ["Authorization", `Bearer ${ADMIN_TOKEN}`],
        ["Content-Encoding", "identity"],
        ["Content-Type", "application/json; charset=latin1"],
      ],
      omitContentLength: true,
    });
    expect(invalidCharset.status).toBe(400);
    assertStaticError(JSON.parse(invalidCharset.body) as unknown, "BAD_REQUEST", "Bad request");
    expectNoLeaks(invalidCharset.body, forbiddenHeaderLeaks);
    expect(embedCalls).toBe(callsBeforeInvalidCharset);
    requests += 1;

    await waitForLogLines(lines, requests);
    assertSafeLogs(lines, forbiddenHeaderLeaks);
  }, 60_000);
});

describe("body parser client error mapping", () => {
  it("maps malformed gzip, unsupported charset and unsupported content-encoding to static 400 BAD_REQUEST", async () => {
    let now = 1_000_000;
    const { app, lines } = await boot(adminConfig(), { now: () => now });
    const server = app.getHttpServer();

    const cases: readonly (() => request.Test)[] = [
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
          .set("Content-Type", "application/json")
          .set("Content-Encoding", "gzip")
          .send(Buffer.from("SENTINEL_F8_NOT_GZIP")),
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
          .set("Content-Type", "application/json; charset=latin1")
          .send(JSON.stringify({ payload: "SENTINEL_F8_CHARSET" })),
      () =>
        request(server)
          .post("/api/admin/ingest")
          .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
          .set("Content-Type", "application/json")
          .set("Content-Encoding", "compress")
          .send(JSON.stringify({ payload: "SENTINEL_F8_ENCODING" })),
    ];

    for (const send of cases) {
      now += ADMIN_RATE_LIMIT_WINDOW_MS;
      const response = await send();
      expect(response.status).toBe(400);
      assertStaticError(response.body, "BAD_REQUEST", "Bad request");
      expectNoLeaks(response.text, [
        "SENTINEL_F8",
        "SyntaxError",
        "stack",
        " at ",
        "charset",
        "encoding",
        "gzip",
        "compress",
        "latin1",
      ]);
    }

    await waitForLogLines(lines, 3);
    assertSafeLogs(lines, ["SENTINEL_F8", "charset", "encoding", "gzip", "compress", "latin1"]);
  });
});

describe("admin ingestion failures", () => {
  it("maps ProviderError to a static 502 PROVIDER_ERROR without leaking paths or content", async () => {
    const failingEmbeddings: EmbeddingsProvider = {
      async embedQuery(): Promise<readonly number[]> {
        throw new ProviderError("invalid_vector");
      },
      async embedDocuments(): Promise<readonly (readonly number[])[]> {
        throw new ProviderError("invalid_vector");
      },
    };
    const { app, lines } = await boot(adminConfig(), { embeddingsProvider: failingEmbeddings });
    const response = await request(app.getHttpServer())
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("X-Forwarded-For", FORWARDED_IP_SENTINEL)
      .send({ source: `/${CLIENT_PATH_SENTINEL}`, path: `../${CLIENT_PATH_SENTINEL}` });

    expect(response.status).toBe(502);
    assertStaticError(response.body, "PROVIDER_ERROR", "Provider error");
    expectNoLeaks(response.text, [
      ADMIN_TOKEN,
      CLIENT_PATH_SENTINEL,
      FORWARDED_IP_SENTINEL,
      "ProviderError",
      "invalid_vector",
      "stack",
      "corpus/music-saas",
      "127.0.0.1",
      "::1",
      "Bearer",
    ]);

    await waitForLogLines(lines, 1);
    assertSafeLogs(lines, ["ProviderError", "invalid_vector"]);
  });

  it("maps database failures to a static 500 INTERNAL_ERROR without leaking internals", async () => {
    const { app, lines } = await boot(adminConfig());
    const response = await request(app.getHttpServer())
      .post("/api/admin/ingest")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .set("X-Forwarded-For", FORWARDED_IP_SENTINEL)
      .send({ source: `/${CLIENT_PATH_SENTINEL}` });

    expect(response.status).toBe(500);
    assertStaticError(response.body, "INTERNAL_ERROR", "Internal server error");
    expectNoLeaks(response.text, [
      ADMIN_TOKEN,
      CLIENT_PATH_SENTINEL,
      FORWARDED_IP_SENTINEL,
      "postgresql://",
      "brief_a_tickets",
      "Prisma",
      "prisma",
      "127.0.0.1",
      "stack",
      " at ",
      "corpus/music-saas",
      "Bearer",
    ]);

    await waitForLogLines(lines, 1);
    assertSafeLogs(lines, ["brief_a_tickets", "Prisma", "prisma", "stack", " at "]);
  }, 15_000);

  it("never opens a database connection for 404, 503, 413, 400, 401 or 429 rejections", async () => {
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    const databaseUrl = `postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:${address.port}/brief_a_tickets`;

    try {
      const disabled = await boot(
        baseConfig({
          ADMIN_INGEST_ENABLED: "false",
          DATABASE_URL: databaseUrl,
          DIRECT_URL: databaseUrl,
        }),
      );
      const disabledServer = disabled.app.getHttpServer();
      const notFound = await request(disabledServer)
        .post("/api/admin/ingest")
        .set("Content-Type", "application/json")
        .send("{broken");
      expect(notFound.status).toBe(404);
      const generationDisabled = await request(disabledServer)
        .post("/api/generations")
        .set("Content-Type", "application/json")
        .send("{broken");
      expect(generationDisabled.status).toBe(503);

      let enabledNow = 1_000_000;
      const enabled = await boot(
        adminConfig({
          DATABASE_URL: databaseUrl,
          DIRECT_URL: databaseUrl,
        }),
        { now: () => enabledNow },
      );
      const enabledServer = enabled.app.getHttpServer();
      const oversized = JSON.stringify({ payload: "x".repeat(JSON_BODY_LIMIT_BYTES) });
      expect(
        (
          await request(enabledServer)
            .post("/api/admin/ingest")
            .set("Content-Type", "application/json")
            .send("{broken")
        ).status,
      ).toBe(401);
      expect(
        (
          await request(enabledServer)
            .post("/api/admin/ingest")
            .set("Content-Type", "application/json")
            .send(oversized)
        ).status,
      ).toBe(401);
      enabledNow += ADMIN_RATE_LIMIT_WINDOW_MS;
      expect(
        (
          await request(enabledServer)
            .post("/api/admin/ingest")
            .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
            .set("Content-Type", "application/json")
            .send(oversized)
        ).status,
      ).toBe(413);
      expect(
        (
          await request(enabledServer)
            .post("/api/admin/ingest")
            .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
            .set("Content-Type", "application/json")
            .send("{broken")
        ).status,
      ).toBe(400);
      for (let index = 0; index < 3; index += 1) {
        expect(
          (
            await request(enabledServer)
              .post("/api/admin/ingest")
              .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
              .set("Content-Type", "application/json")
              .send("{broken")
          ).status,
        ).toBe(400);
      }
      expect(
        (
          await request(enabledServer)
            .post("/api/admin/ingest")
            .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
            .set("Content-Type", "application/json")
            .send("{broken")
        ).status,
      ).toBe(429);

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(connections).toBe(0);
      await waitForLogLines(disabled.lines, 2);
      assertSafeLogs(disabled.lines);
      await waitForLogLines(enabled.lines, 8);
      assertSafeLogs(enabled.lines);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  }, 15_000);
});
