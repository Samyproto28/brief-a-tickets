import "reflect-metadata";
import { createServer } from "node:net";
import type { INestApplication } from "@nestjs/common";
import {
  BadRequestException,
  Controller,
  Get,
  HttpException,
  Module,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  apiErrorSchema,
  statusResponseSchema,
  type ApiError,
  type StatusResponse,
} from "@brief-a-tickets/contracts";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { parseConfig, type AppConfig } from "../../src/config/index.js";
import { ApiExceptionFilter } from "../../src/http/api-exception.filter.js";
import { ApiHttpException } from "../../src/http/api-http.exception.js";

const UNREACHABLE_DATABASE_URL =
  "postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:1/brief_a_tickets";
const SECRET_SENTINEL = "SECRET_MESSAGE_SENTINEL_4c9f";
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

async function boot(config: AppConfig): Promise<INestApplication> {
  const app = await createApp(config);
  apps.push(app);
  await app.init();
  return app;
}

function assertApiError(body: unknown): ApiError {
  const parsed = apiErrorSchema.parse(body);
  expect(parsed).toEqual(body);
  expect(JSON.stringify(body)).not.toContain(SECRET_SENTINEL);
  expect(JSON.stringify(body)).not.toContain("postgresql://");
  expect(JSON.stringify(body)).not.toContain("stack");
  return parsed;
}

@Controller("test-errors")
class TestErrorsController {
  @Get("http-400")
  badRequest(): never {
    throw new BadRequestException(SECRET_SENTINEL);
  }

  @Get("http-404")
  notFound(): never {
    throw new NotFoundException(SECRET_SENTINEL);
  }

  @Get("http-401")
  unauthorized(): never {
    throw new HttpException(SECRET_SENTINEL, 401);
  }

  @Get("http-413")
  payloadTooLarge(): never {
    throw new HttpException(SECRET_SENTINEL, 413);
  }

  @Get("http-429")
  rateLimited(): never {
    throw new HttpException(SECRET_SENTINEL, 429);
  }

  @Get("http-502")
  providerFailure(): never {
    throw new HttpException(SECRET_SENTINEL, 502);
  }

  @Get("http-503")
  unavailable(): never {
    throw new ServiceUnavailableException(SECRET_SENTINEL);
  }

  @Get("api-503")
  apiUnavailable(): never {
    throw new ApiHttpException("SERVICE_UNAVAILABLE");
  }

  @Get("api-unauthorized")
  apiUnauthorized(): never {
    throw new ApiHttpException("UNAUTHORIZED");
  }

  @Get("api-payload-too-large")
  apiPayloadTooLarge(): never {
    throw new ApiHttpException("PAYLOAD_TOO_LARGE");
  }

  @Get("api-rate-limited")
  apiRateLimited(): never {
    throw new ApiHttpException("RATE_LIMITED");
  }

  @Get("api-provider-error")
  apiProviderError(): never {
    throw new ApiHttpException("PROVIDER_ERROR");
  }

  @Get("api-generation-invalid")
  apiGenerationInvalid(): never {
    throw new ApiHttpException("GENERATION_INVALID");
  }

  @Get("api-generation-disabled")
  apiGenerationDisabled(): never {
    throw new ApiHttpException("GENERATION_DISABLED");
  }

  @Get("unmapped-status")
  unmappedStatus(): never {
    throw new HttpException(SECRET_SENTINEL, 418);
  }

  @Get("unexpected")
  unexpected(): never {
    throw new Error(`${SECRET_SENTINEL} postgresql://user:pass@localhost:5432/db`);
  }
}

@Module({ controllers: [TestErrorsController] })
class TestErrorsModule {}

async function bootErrorApp(): Promise<INestApplication> {
  const app = await NestFactory.create(TestErrorsModule, { logger: false });
  app.useGlobalFilters(new ApiExceptionFilter());
  apps.push(app);
  await app.init();
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("GET /api/status", () => {
  it("boots with an unreachable database and returns the exact default contract", async () => {
    const app = await boot(testConfig());
    const response = await request(app.getHttpServer()).get("/api/status").expect(200);

    expect(response.body).toEqual({
      generationEnabled: false,
      demoKeyEnabled: false,
      byokEnabled: false,
    });
    expect(Object.keys(response.body as StatusResponse).sort()).toEqual([
      "byokEnabled",
      "demoKeyEnabled",
      "generationEnabled",
    ]);
    expect(statusResponseSchema.parse(response.body)).toEqual(response.body);
    expect(response.headers["content-type"]).toContain("application/json");
  });

  it("boots and serves status without opening any Prisma connection", async () => {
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
      const reachableButUntouchedUrl = `postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:${address.port}/brief_a_tickets`;
      const app = await boot(
        testConfig({
          DATABASE_URL: reachableButUntouchedUrl,
          DIRECT_URL: reachableButUntouchedUrl,
        }),
      );

      const response = await request(app.getHttpServer()).get("/api/status").expect(200);
      expect(statusResponseSchema.parse(response.body)).toEqual(response.body);
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(connections).toBe(0);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("returns only the three public flags and never exposes the admin flag", async () => {
    const app = await boot(
      testConfig({
        GENERATION_ENABLED: "true",
        DEMO_KEY_ENABLED: "false",
        BYOK_ENABLED: "true",
        ADMIN_INGEST_ENABLED: "true",
        ADMIN_INGEST_TOKEN: "admin-token-placeholder",
        OPENROUTER_API_KEY_DEMO: "demo-key-placeholder",
      }),
    );
    const response = await request(app.getHttpServer()).get("/api/status").expect(200);

    expect(response.body).toEqual({
      generationEnabled: true,
      demoKeyEnabled: false,
      byokEnabled: true,
    });
    expect(response.body).not.toHaveProperty("adminIngestEnabled");
    expect(JSON.stringify(response.body)).not.toContain("admin");
    expect(JSON.stringify(response.body)).not.toContain("placeholder");
    expect(statusResponseSchema.parse(response.body)).toEqual(response.body);
  });

  it("sends helmet security headers", async () => {
    const app = await boot(testConfig());
    const response = await request(app.getHttpServer()).get("/api/status").expect(200);

    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(response.headers["content-security-policy"]).toBeDefined();
    expect(response.headers["strict-transport-security"]).toBeDefined();
  });

  it("allows exact configured origins and rejects others without credentials", async () => {
    const app = await boot(
      testConfig({ WEB_ORIGIN: "http://localhost:3000, https://allowed.example" }),
    );

    for (const origin of ["http://localhost:3000", "https://allowed.example"]) {
      const response = await request(app.getHttpServer())
        .get("/api/status")
        .set("Origin", origin)
        .expect(200);
      expect(response.headers["access-control-allow-origin"]).toBe(origin);
      expect(response.headers["access-control-allow-credentials"]).toBeUndefined();
    }

    const disallowed = await request(app.getHttpServer())
      .get("/api/status")
      .set("Origin", "https://evil.example")
      .expect(200);
    expect(disallowed.headers["access-control-allow-origin"]).toBeUndefined();
    expect(disallowed.headers["access-control-allow-credentials"]).toBeUndefined();

    const preflight = await request(app.getHttpServer())
      .options("/api/status")
      .set("Origin", "http://localhost:3000")
      .set("Access-Control-Request-Method", "GET")
      .expect(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(preflight.headers["access-control-allow-credentials"]).toBeUndefined();
  });
});

describe("HTTP error boundary", () => {
  it("maps unknown routes to the generic ApiError envelope", async () => {
    const app = await boot(testConfig());
    const response = await request(app.getHttpServer()).get("/api/does-not-exist").expect(404);

    expect(response.body).toEqual({
      error: { code: "NOT_FOUND", message: "Not found" },
    });
    const envelope = assertApiError(response.body);
    expect(envelope.error.code).toBe("NOT_FOUND");
    expect(JSON.stringify(response.body)).not.toContain("Cannot GET");
  });

  it("maps malformed JSON to a generic BAD_REQUEST envelope", async () => {
    const app = await boot(testConfig());
    const response = await request(app.getHttpServer())
      .post("/api/status")
      .set("Content-Type", "application/json")
      .send("{not-json")
      .expect(400);

    expect(response.body).toEqual({
      error: { code: "BAD_REQUEST", message: "Bad request" },
    });
    assertApiError(response.body);
    expect(response.text).not.toContain("SyntaxError");
    expect(response.text).not.toContain(" at ");
  });

  it("maps Nest HttpExceptions and unexpected errors without leaking details", async () => {
    const app = await bootErrorApp();

    const expectations = [
      { path: "/test-errors/http-400", status: 400, code: "BAD_REQUEST", message: "Bad request" },
      {
        path: "/test-errors/http-401",
        status: 401,
        code: "UNAUTHORIZED",
        message: "Unauthorized",
      },
      { path: "/test-errors/http-404", status: 404, code: "NOT_FOUND", message: "Not found" },
      {
        path: "/test-errors/http-413",
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "Payload too large",
      },
      {
        path: "/test-errors/http-429",
        status: 429,
        code: "RATE_LIMITED",
        message: "Rate limited",
      },
      {
        path: "/test-errors/http-502",
        status: 502,
        code: "PROVIDER_ERROR",
        message: "Provider error",
      },
      {
        path: "/test-errors/http-503",
        status: 503,
        code: "SERVICE_UNAVAILABLE",
        message: "Service unavailable",
      },
      {
        path: "/test-errors/api-503",
        status: 503,
        code: "SERVICE_UNAVAILABLE",
        message: "Service unavailable",
      },
      {
        path: "/test-errors/api-unauthorized",
        status: 401,
        code: "UNAUTHORIZED",
        message: "Unauthorized",
      },
      {
        path: "/test-errors/api-payload-too-large",
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "Payload too large",
      },
      {
        path: "/test-errors/api-rate-limited",
        status: 429,
        code: "RATE_LIMITED",
        message: "Rate limited",
      },
      {
        path: "/test-errors/api-provider-error",
        status: 502,
        code: "PROVIDER_ERROR",
        message: "Provider error",
      },
      {
        path: "/test-errors/api-generation-invalid",
        status: 502,
        code: "GENERATION_INVALID",
        message: "Generation invalid",
      },
      {
        path: "/test-errors/api-generation-disabled",
        status: 503,
        code: "GENERATION_DISABLED",
        message: "Generation disabled",
      },
      {
        path: "/test-errors/unmapped-status",
        status: 500,
        code: "INTERNAL_ERROR",
        message: "Internal server error",
      },
      {
        path: "/test-errors/unexpected",
        status: 500,
        code: "INTERNAL_ERROR",
        message: "Internal server error",
      },
    ];

    for (const expected of expectations) {
      const response = await request(app.getHttpServer())
        .get(expected.path)
        .expect(expected.status);
      expect(response.body).toEqual({
        error: { code: expected.code, message: expected.message },
      });
      assertApiError(response.body);
      expect(JSON.stringify(response.body)).not.toContain("Prisma");
      expect(JSON.stringify(response.body)).not.toContain("at ");
    }
  });
});
