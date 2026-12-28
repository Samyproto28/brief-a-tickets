import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { parseConfig, type AppConfig } from "../../src/config/index.js";
import { createJsonLogger, type LogSink } from "../../src/logging/index.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:1/brief_a_tickets";
const FIXED_NOW = new Date("2026-12-28T12:34:56.789Z");
const ALLOWED_KEYS = new Set([
  "timestamp",
  "level",
  "event",
  "requestId",
  "method",
  "path",
  "statusCode",
  "durationMs",
  "code",
]);

const SENTINELS = {
  query: "SENTINEL_QUERY_1a2b",
  brief: "SENTINEL_BRIEF_3c4d",
  prompt: "SENTINEL_PROMPT_5e6f",
  response: "SENTINEL_RESPONSE_7a8b",
  cookie: "SENTINEL_COOKIE_9c0d",
  authorization: "SENTINEL_AUTH_1e2f",
  email: "SENTINEL_EMAIL_3a4b",
  ip: "SENTINEL_FORWARDED_IP_5c6d",
  database: "SENTINEL_DATABASE_URL_7e8f",
};
const apps: INestApplication[] = [];

function testConfig(): AppConfig {
  return parseConfig({
    APP_ENV: "test",
    WEB_ORIGIN: "http://localhost:3000",
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DIRECT_URL: UNREACHABLE_DATABASE_URL,
  });
}

async function boot(): Promise<{ app: INestApplication; lines: string[]; sink: LogSink }> {
  const lines: string[] = [];
  const sink: LogSink = {
    write(line) {
      lines.push(line);
    },
  };
  const app = await createApp(testConfig(), {
    logger: createJsonLogger({ sink, now: () => FIXED_NOW }),
  });
  apps.push(app);
  await app.init();
  return { app, lines, sink };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("HTTP request logging", () => {
  it("logs one allowlisted JSON line per request without query, headers, body, IP or error messages", async () => {
    const { app, lines } = await boot();
    const server = app.getHttpServer();

    await request(server)
      .get(`/api/status?secret=${SENTINELS.query}`)
      .set("Cookie", `session=${SENTINELS.cookie}`)
      .set("Authorization", `Bearer ${SENTINELS.authorization}`)
      .set("X-Forwarded-For", SENTINELS.ip)
      .set("X-User-Email", SENTINELS.email)
      .send({
        brief: SENTINELS.brief,
        prompt: SENTINELS.prompt,
        response: SENTINELS.response,
        databaseUrl: SENTINELS.database,
      })
      .expect(200);

    const notFound = await request(server)
      .post(`/api/does-not-exist?token=${SENTINELS.query}`)
      .set("Cookie", `session=${SENTINELS.cookie}`)
      .set("Authorization", `Bearer ${SENTINELS.authorization}`)
      .set("X-Forwarded-For", SENTINELS.ip)
      .set("X-User-Email", SENTINELS.email)
      .send({
        brief: SENTINELS.brief,
        prompt: SENTINELS.prompt,
        response: SENTINELS.response,
        databaseUrl: SENTINELS.database,
      })
      .expect(404);
    expect(notFound.text).not.toContain("Cannot POST");

    await vi.waitFor(() => {
      expect(lines).toHaveLength(2);
    });

    const serializedAll = lines.join("");
    for (const sentinel of [
      ...Object.values(SENTINELS),
      "postgresql://",
      "Cannot GET",
      "Cannot POST",
      "Not found",
      "127.0.0.1",
      "::1",
      "session=",
      "Bearer ",
    ]) {
      expect(serializedAll).not.toContain(sentinel);
    }

    const parsedLines = lines.map((line) => {
      expect(line.endsWith("\n")).toBe(true);
      expect(line.slice(0, -1)).not.toContain("\n");
      const parsed = JSON.parse(line) as Record<string, unknown>;
      for (const key of Object.keys(parsed)) {
        expect(ALLOWED_KEYS.has(key)).toBe(true);
      }
      expect(parsed.timestamp).toBe(FIXED_NOW.toISOString());
      expect(parsed.level).toBe("info");
      expect(parsed.event).toBe("http_request");
      expect(typeof parsed.requestId).toBe("string");
      expect((parsed.requestId as string).length).toBeGreaterThan(0);
      expect(typeof parsed.durationMs).toBe("number");
      expect(Number.isFinite(parsed.durationMs)).toBe(true);
      expect(parsed.durationMs).toBeGreaterThanOrEqual(0);
      return parsed;
    });

    expect(parsedLines[0]).toEqual({
      timestamp: FIXED_NOW.toISOString(),
      level: "info",
      event: "http_request",
      requestId: expect.any(String),
      method: "GET",
      path: "/api/status",
      statusCode: 200,
      durationMs: expect.any(Number),
    });
    expect(parsedLines[1]).toEqual({
      timestamp: FIXED_NOW.toISOString(),
      level: "info",
      event: "http_request",
      requestId: expect.any(String),
      method: "POST",
      path: "/api/does-not-exist",
      statusCode: 404,
      durationMs: expect.any(Number),
    });
    expect(parsedLines[0]?.requestId).not.toBe(parsedLines[1]?.requestId);
  });

  it("uses the JSON stdout logger by default and emits no Nest logger output", async () => {
    const chunks: string[] = [];
    const writeSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    });
    try {
      const app = await createApp(testConfig());
      apps.push(app);
      await app.init();
      await request(app.getHttpServer()).get("/api/status").expect(200);

      await vi.waitFor(() => {
        expect(chunks.filter((chunk) => chunk.includes('"event":"http_request"'))).toHaveLength(1);
      });

      const line = chunks.find((chunk) => chunk.includes('"event":"http_request"')) ?? "";
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(parsed).toEqual({
        timestamp: expect.any(String),
        level: "info",
        event: "http_request",
        requestId: expect.any(String),
        method: "GET",
        path: "/api/status",
        statusCode: 200,
        durationMs: expect.any(Number),
      });
      expect(chunks.join("")).not.toContain("[Nest]");
    } finally {
      writeSpy.mockRestore();
    }
  });
});
