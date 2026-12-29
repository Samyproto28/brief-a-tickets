import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { apiErrorSchema, statusResponseSchema } from "@brief-a-tickets/contracts";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, type CreateAppOptions } from "../../src/app.js";
import { parseConfig, type AppConfig } from "../../src/config/index.js";
import {
  EMBEDDING_DIMENSION,
  EMBEDDINGS_PROVIDER,
  LocalEmbeddingsProvider,
  type EmbeddingsProvider,
  type LocalEmbeddingModelLoader,
  type LocalModelRuntime,
} from "../../src/embeddings/index.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:1/brief_a_tickets";
const FORBIDDEN_HEALTH_TOKENS = [
  "stack",
  "Prisma",
  "prisma",
  "postgresql://",
  "postgres://",
  "DATABASE_URL",
  "brief_a_tickets",
  "127.0.0.1",
  "vector",
  "pg_extension",
  "Model artifact",
  "loader",
];

const apps: INestApplication[] = [];

function localConfig(): AppConfig {
  return parseConfig({
    APP_ENV: "local",
    LLM_PROVIDER: "fake",
    EMBEDDINGS_PROVIDER: "local",
    WEB_ORIGIN: "http://localhost:3000",
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    DIRECT_URL: UNREACHABLE_DATABASE_URL,
  });
}

async function boot(options: CreateAppOptions = {}): Promise<INestApplication> {
  const app = await createApp(localConfig(), options);
  apps.push(app);
  await app.init();
  return app;
}

function unitVector(): readonly number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) => (index === 0 ? 1 : 0));
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("lazy local embeddings composition", () => {
  it("boots with EMBEDDINGS_PROVIDER=local and serves /api/status 200 and generic /health 503 without calling the loader", async () => {
    let loaderCalls = 0;
    const localModelLoader: LocalEmbeddingModelLoader = {
      getRuntime: async () => {
        loaderCalls += 1;
        throw new Error("loader should not be invoked during boot or health checks");
      },
    };
    const app = await boot({ localModelLoader });

    const statusResponse = await request(app.getHttpServer()).get("/api/status").expect(200);
    expect(statusResponse.body).toEqual({
      generationEnabled: false,
      demoKeyEnabled: false,
      byokEnabled: false,
    });
    expect(statusResponseSchema.parse(statusResponse.body)).toEqual(statusResponse.body);

    const healthResponse = await request(app.getHttpServer()).get("/health").expect(503);
    expect(healthResponse.body).toEqual({
      error: { code: "SERVICE_UNAVAILABLE", message: "Service unavailable" },
    });
    expect(apiErrorSchema.parse(healthResponse.body)).toEqual(healthResponse.body);
    for (const forbidden of FORBIDDEN_HEALTH_TOKENS) {
      expect(healthResponse.text).not.toContain(forbidden);
    }

    expect(loaderCalls).toBe(0);
  }, 15_000);

  it("uses an injected embeddingsProvider as the EMBEDDINGS_PROVIDER token without touching the loader", async () => {
    const sentinelVector = unitVector();
    let loaderCalls = 0;
    const embeddingsProvider: EmbeddingsProvider = {
      embedQuery: async () => sentinelVector,
      embedDocuments: async (texts) => texts.map(() => sentinelVector),
    };
    const localModelLoader: LocalEmbeddingModelLoader = {
      getRuntime: async () => {
        loaderCalls += 1;
        throw new Error("loader should not be called");
      },
    };

    const app = await boot({ embeddingsProvider, localModelLoader });
    const resolved = app.get<EmbeddingsProvider>(EMBEDDINGS_PROVIDER);

    expect(resolved).toBe(embeddingsProvider);
    expect(await resolved.embedQuery("consulta")).toBe(sentinelVector);
    expect(await resolved.embedDocuments(["documento"])).toEqual([sentinelVector]);
    expect(loaderCalls).toBe(0);
  });

  it("wires an injected localModelLoader into the resolved LocalEmbeddingsProvider", async () => {
    const runtimeVector = unitVector();
    let loaderCalls = 0;
    const localModelLoader: LocalEmbeddingModelLoader = {
      getRuntime: async (): Promise<LocalModelRuntime> => {
        loaderCalls += 1;
        return { embed: async (texts) => texts.map(() => runtimeVector) };
      },
    };

    const app = await boot({ localModelLoader });
    const provider = app.get<EmbeddingsProvider>(EMBEDDINGS_PROVIDER);

    expect(provider).toBeInstanceOf(LocalEmbeddingsProvider);
    expect(loaderCalls).toBe(0);
    const vector = await provider.embedQuery("consulta");
    expect(vector).toEqual(runtimeVector);
    expect(loaderCalls).toBe(1);
  });
});
