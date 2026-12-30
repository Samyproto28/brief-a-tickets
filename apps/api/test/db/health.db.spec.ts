import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { apiErrorSchema, healthOkSchema, statusResponseSchema } from "@brief-a-tickets/contracts";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, type CreateAppOptions } from "../../src/app.js";
import { parseConfig, type AppConfig } from "../../src/config/index.js";
import type { LocalEmbeddingModelLoader } from "../../src/embeddings/index.js";
import { createJsonLogger, type LogSink } from "../../src/logging/index.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://leakcheck_user:leakcheck_pass@127.0.0.1:1/brief_a_tickets";
const FORBIDDEN_FAILURE_TOKENS = [
  "stack",
  "Prisma",
  "prisma",
  "postgresql://",
  "postgres://",
  "DATABASE_URL",
  "leakcheck_user",
  "leakcheck_pass",
  "brief_a_tickets",
  "127.0.0.1",
  "vector",
  "pg_extension",
];
const apps: INestApplication[] = [];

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

function realConfig(): AppConfig {
  return parseConfig({
    APP_ENV: "test",
    WEB_ORIGIN: "http://localhost:3000",
    ...databaseEnvironment(),
  });
}

function unreachableConfig(): AppConfig {
  return parseConfig({
    APP_ENV: "test",
    WEB_ORIGIN: "http://localhost:3000",
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DIRECT_URL: UNREACHABLE_DATABASE_URL,
  });
}

function localEmbeddingsConfig(): AppConfig {
  return parseConfig({
    APP_ENV: "local",
    LLM_PROVIDER: "fake",
    EMBEDDINGS_PROVIDER: "local",
    WEB_ORIGIN: "http://localhost:3000",
    ...databaseEnvironment(),
  });
}

async function boot(
  config: AppConfig,
  options: Pick<CreateAppOptions, "embeddingsProvider" | "localModelLoader"> = {},
): Promise<{ app: INestApplication; lines: string[] }> {
  const lines: string[] = [];
  const sink: LogSink = {
    write(line) {
      lines.push(line);
    },
  };
  const app = await createApp(config, {
    ...options,
    logger: createJsonLogger({ sink }),
  });
  apps.push(app);
  await app.init();
  return { app, lines };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("GET /health", () => {
  it("returns 200 with db ok and pgvector true against migrated PostgreSQL", async () => {
    const { app, lines } = await boot(realConfig());

    const response = await request(app.getHttpServer()).get("/health").expect(200);

    expect(response.body).toEqual({ db: "ok", pgvector: true });
    expect(Object.keys(response.body as Record<string, unknown>)).toEqual(["db", "pgvector"]);
    expect(healthOkSchema.parse(response.body)).toEqual(response.body);

    await vi.waitFor(() => {
      expect(lines).toHaveLength(1);
    });
    const logText = lines.join("");
    expect(logText).not.toContain("postgresql://");
    expect(logText).not.toContain("postgres://");
    expect(logText).not.toContain("DATABASE_URL");
    const logRecord = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(logRecord).toMatchObject({
      event: "http_request",
      method: "GET",
      path: "/health",
      statusCode: 200,
    });
  }, 15_000);

  it("returns a generic 503 ApiError without leaking internals when the database is unreachable", async () => {
    const { app, lines } = await boot(unreachableConfig());

    const response = await request(app.getHttpServer()).get("/health").expect(503);

    expect(response.body).toEqual({
      error: { code: "SERVICE_UNAVAILABLE", message: "Service unavailable" },
    });
    expect(apiErrorSchema.parse(response.body)).toEqual(response.body);
    const responseText = response.text;
    for (const forbidden of FORBIDDEN_FAILURE_TOKENS) {
      expect(responseText).not.toContain(forbidden);
    }

    await vi.waitFor(() => {
      expect(lines).toHaveLength(1);
    });
    const logText = lines.join("");
    for (const forbidden of FORBIDDEN_FAILURE_TOKENS) {
      expect(logText).not.toContain(forbidden);
    }
    const logRecord = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(logRecord).toMatchObject({
      event: "http_request",
      method: "GET",
      path: "/health",
      statusCode: 503,
    });

    const healthy = await boot(realConfig());
    const healthyResponse = await request(healthy.app.getHttpServer()).get("/health").expect(200);
    expect(healthOkSchema.parse(healthyResponse.body)).toEqual({
      db: "ok",
      pgvector: true,
    });
  }, 15_000);

  it("serves /health 200 and /api/status 200 with local embeddings configured without calling the loader", async () => {
    let loaderCalls = 0;
    const localModelLoader: LocalEmbeddingModelLoader = {
      getRuntime: async () => {
        loaderCalls += 1;
        throw new Error("loader should not be called");
      },
    };
    const { app } = await boot(localEmbeddingsConfig(), { localModelLoader });

    const healthResponse = await request(app.getHttpServer()).get("/health").expect(200);
    expect(healthResponse.body).toEqual({ db: "ok", pgvector: true });
    expect(healthOkSchema.parse(healthResponse.body)).toEqual(healthResponse.body);

    const statusResponse = await request(app.getHttpServer()).get("/api/status").expect(200);
    expect(statusResponse.body).toEqual({
      generationEnabled: false,
      demoKeyEnabled: false,
      byokEnabled: false,
    });
    expect(statusResponseSchema.parse(statusResponse.body)).toEqual(statusResponse.body);

    expect(loaderCalls).toBe(0);
  }, 15_000);
});
