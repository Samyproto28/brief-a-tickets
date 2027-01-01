import { describe, expect, it } from "vitest";
import {
  APP_CONFIG,
  ConfigValidationError,
  GENERATION_DEFAULTS,
  parseConfig,
  provideAppConfig,
  type AppConfig,
  type EnvSource,
} from "./index.js";

const DATABASE_URL = "postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:5432/brief_a_tickets";
const DIRECT_URL = "postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:5432/brief_a_tickets";
const BASE_ENV: EnvSource = {
  DATABASE_URL,
  DIRECT_URL,
  WEB_ORIGIN: "http://localhost:3000",
};

function envWith(overrides: EnvSource): EnvSource {
  return { ...BASE_ENV, ...overrides };
}

function expectConfigError(source: EnvSource): ConfigValidationError {
  try {
    parseConfig(source);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigValidationError);
    return error as ConfigValidationError;
  }
  throw new Error("Expected parseConfig to throw ConfigValidationError");
}

function expectNoLeak(error: ConfigValidationError, value: string): void {
  expect(error.message).not.toContain(value);
  expect(JSON.stringify(error.issues)).not.toContain(value);
  expect(String(error)).not.toContain(value);
}

describe("GENERATION_DEFAULTS", () => {
  it("exports the exact product and evaluation defaults used by the schema", () => {
    expect(GENERATION_DEFAULTS).toEqual({
      llmModel: "google/gemma-4-26b-a4b-it:free",
      chunkSize: 500,
      chunkOverlap: 75,
      topK: 5,
      maxTickets: 8,
      maxOutputTokens: 3500,
      llmTimeoutMs: 45000,
      embeddingsTimeoutMs: 10000,
    });
    const config = parseConfig(envWith({}));
    expect(config.llm.model).toBe(GENERATION_DEFAULTS.llmModel);
    expect(config.ingestion.chunkSize).toBe(GENERATION_DEFAULTS.chunkSize);
    expect(config.ingestion.chunkOverlap).toBe(GENERATION_DEFAULTS.chunkOverlap);
    expect(config.retrieval.topK).toBe(GENERATION_DEFAULTS.topK);
    expect(config.generation.maxTickets).toBe(GENERATION_DEFAULTS.maxTickets);
    expect(config.llm.maxOutputTokens).toBe(GENERATION_DEFAULTS.maxOutputTokens);
    expect(config.llm.timeoutMs).toBe(GENERATION_DEFAULTS.llmTimeoutMs);
    expect(config.embeddings.timeoutMs).toBe(GENERATION_DEFAULTS.embeddingsTimeoutMs);
  });
});

describe("parseConfig", () => {
  it("applies safe defaults", () => {
    const config = parseConfig(envWith({}));

    expect(config).toEqual({
      appEnv: "local",
      port: 3001,
      flags: {
        generationEnabled: false,
        demoKeyEnabled: false,
        byokEnabled: false,
        adminIngestEnabled: false,
      },
      llm: {
        provider: "fake",
        model: "google/gemma-4-26b-a4b-it:free",
        apiKeyDemo: undefined,
        timeoutMs: 45000,
        maxOutputTokens: 3500,
      },
      embeddings: { provider: "fake", timeoutMs: 10000 },
      ingestion: { chunkSize: 500, chunkOverlap: 75 },
      retrieval: { topK: 5 },
      generation: { maxTickets: 8 },
      admin: { token: undefined },
      webOrigins: ["http://localhost:3000"],
      database: { url: DATABASE_URL, directUrl: DIRECT_URL },
    });
    expect(config.llm.apiKeyDemo).toBeUndefined();
    expect(config.admin.token).toBeUndefined();
  });

  it("maps explicit values and normalizes origins", () => {
    const config = parseConfig(
      envWith({
        APP_ENV: "staging",
        PORT: "4321",
        GENERATION_ENABLED: "true",
        DEMO_KEY_ENABLED: "true",
        BYOK_ENABLED: "false",
        ADMIN_INGEST_ENABLED: "true",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
        LLM_MODEL: "custom/model",
        LLM_TIMEOUT_MS: "12000",
        EMBEDDINGS_TIMEOUT_MS: "2500",
        MAX_OUTPUT_TOKENS: "1200",
        LLM_REASONING_MAX_TOKENS: "64",
        MAX_TICKETS: "4",
        CHUNK_SIZE: "800",
        CHUNK_OVERLAP: "100",
        TOP_K: "7",
        OPENROUTER_API_KEY_DEMO: "demo-key-placeholder",
        ADMIN_INGEST_TOKEN: " admin-token-placeholder ",
        WEB_ORIGIN: "http://localhost:3000/, https://example.com ",
        DATABASE_URL: "postgres://brief_a_tickets:placeholder@localhost:5432/brief_a_tickets",
        DIRECT_URL: "postgresql://brief_a_tickets:placeholder@localhost:5432/brief_a_tickets",
      }),
    );

    expect(config.appEnv).toBe("staging");
    expect(config.port).toBe(4321);
    expect(config.flags).toEqual({
      generationEnabled: true,
      demoKeyEnabled: true,
      byokEnabled: false,
      adminIngestEnabled: true,
    });
    expect(config.llm).toEqual({
      provider: "openrouter",
      model: "custom/model",
      apiKeyDemo: "demo-key-placeholder",
      timeoutMs: 12000,
      maxOutputTokens: 1200,
      reasoningMaxTokens: 64,
    });
    expect(config.embeddings).toEqual({ provider: "local", timeoutMs: 2500 });
    expect(config.ingestion).toEqual({ chunkSize: 800, chunkOverlap: 100 });
    expect(config.retrieval).toEqual({ topK: 7 });
    expect(config.generation).toEqual({ maxTickets: 4 });
    expect(config.admin).toEqual({ token: "admin-token-placeholder" });
    expect(config.webOrigins).toEqual(["http://localhost:3000", "https://example.com"]);
    expect(config.database).toEqual({
      url: "postgres://brief_a_tickets:placeholder@localhost:5432/brief_a_tickets",
      directUrl: "postgresql://brief_a_tickets:placeholder@localhost:5432/brief_a_tickets",
    });
  });

  it("accepts every supported APP_ENV value and rejects unknown ones", () => {
    expect(parseConfig(envWith({ APP_ENV: "local" })).appEnv).toBe("local");
    expect(parseConfig(envWith({ APP_ENV: "test" })).appEnv).toBe("test");
    expect(parseConfig(envWith({ APP_ENV: "staging" })).appEnv).toBe("staging");
    expect(
      parseConfig(
        envWith({
          APP_ENV: "production",
          LLM_PROVIDER: "openrouter",
          EMBEDDINGS_PROVIDER: "local",
        }),
      ).appEnv,
    ).toBe("production");

    const error = expectConfigError(envWith({ APP_ENV: "development" }));
    expect(error.issues.map((issue) => issue.path)).toEqual(["APP_ENV"]);
  });

  it("requires strict true/false flags", () => {
    for (const [key, value] of [
      ["GENERATION_ENABLED", "TRUE"],
      ["DEMO_KEY_ENABLED", "1"],
      ["BYOK_ENABLED", "yes"],
      ["ADMIN_INGEST_ENABLED", ""],
    ] as const) {
      const error = expectConfigError(envWith({ [key]: value }));
      expect(error.issues.map((issue) => issue.path)).toEqual([key]);
    }

    const config = parseConfig(
      envWith({
        GENERATION_ENABLED: "true",
        DEMO_KEY_ENABLED: "false",
        BYOK_ENABLED: "true",
        ADMIN_INGEST_ENABLED: "false",
      }),
    );
    expect(config.flags).toEqual({
      generationEnabled: true,
      demoKeyEnabled: false,
      byokEnabled: true,
      adminIngestEnabled: false,
    });
  });

  it("fails fast on invalid environment without leaking values", () => {
    const sentinel = "SENTINEL_ENV_VALUE_7d1c";
    const tokenSentinel = "SENTINEL_ADMIN_TOKEN_8e2f";
    const error = expectConfigError(
      envWith({
        APP_ENV: `invalid-${sentinel}`,
        PORT: sentinel,
        GENERATION_ENABLED: sentinel,
        LLM_PROVIDER: sentinel,
        EMBEDDINGS_PROVIDER: sentinel,
        LLM_MODEL: "   ",
        LLM_TIMEOUT_MS: sentinel,
        EMBEDDINGS_TIMEOUT_MS: sentinel,
        MAX_OUTPUT_TOKENS: sentinel,
        LLM_REASONING_MAX_TOKENS: sentinel,
        MAX_TICKETS: sentinel,
        CHUNK_SIZE: sentinel,
        CHUNK_OVERLAP: sentinel,
        TOP_K: sentinel,
        ADMIN_INGEST_TOKEN: ` ${tokenSentinel} `,
        OPENROUTER_API_KEY_DEMO: sentinel,
        WEB_ORIGIN: `https://example.com/${sentinel}`,
        DATABASE_URL: `mysql://brief_a_tickets:${sentinel}@localhost:5432/brief_a_tickets`,
        DIRECT_URL: sentinel,
      }),
    );

    expect(error.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        "APP_ENV",
        "PORT",
        "GENERATION_ENABLED",
        "LLM_PROVIDER",
        "EMBEDDINGS_PROVIDER",
        "LLM_MODEL",
        "LLM_TIMEOUT_MS",
        "EMBEDDINGS_TIMEOUT_MS",
        "MAX_OUTPUT_TOKENS",
        "LLM_REASONING_MAX_TOKENS",
        "MAX_TICKETS",
        "CHUNK_SIZE",
        "CHUNK_OVERLAP",
        "TOP_K",
        "WEB_ORIGIN",
        "DATABASE_URL",
        "DIRECT_URL",
      ]),
    );
    for (const issue of error.issues) {
      expect(issue.message.length).toBeGreaterThan(0);
    }
    expectNoLeak(error, sentinel);
    expectNoLeak(error, tokenSentinel);
  });

  it("requires DATABASE_URL, DIRECT_URL and WEB_ORIGIN", () => {
    const error = expectConfigError({});
    expect(error.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["DATABASE_URL", "DIRECT_URL", "WEB_ORIGIN"]),
    );
  });

  it("validates PORT bounds and integers", () => {
    expect(parseConfig(envWith({ PORT: "1" })).port).toBe(1);
    expect(parseConfig(envWith({ PORT: "65535" })).port).toBe(65535);

    for (const value of ["0", "65536", "3001.5", "abc", "", "-1"]) {
      const error = expectConfigError(envWith({ PORT: value }));
      expect(error.issues.map((issue) => issue.path)).toEqual(["PORT"]);
    }
  });

  it("pins the default LLM_MODEL and rejects blank values", () => {
    expect(parseConfig(envWith({})).llm.model).toBe("google/gemma-4-26b-a4b-it:free");
    expect(parseConfig(envWith({ LLM_MODEL: " custom/model " })).llm.model).toBe("custom/model");

    for (const value of ["", "   "]) {
      const error = expectConfigError(envWith({ LLM_MODEL: value }));
      expect(error.issues.map((issue) => issue.path)).toEqual(["LLM_MODEL"]);
    }
  });

  it("rejects fake providers in production", () => {
    const bothFake = expectConfigError(envWith({ APP_ENV: "production" }));
    expect(bothFake.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["LLM_PROVIDER", "EMBEDDINGS_PROVIDER"]),
    );

    const fakeLlm = expectConfigError(
      envWith({ APP_ENV: "production", EMBEDDINGS_PROVIDER: "local" }),
    );
    expect(fakeLlm.issues.map((issue) => issue.path)).toEqual(["LLM_PROVIDER"]);

    const fakeEmbeddings = expectConfigError(
      envWith({ APP_ENV: "production", LLM_PROVIDER: "openrouter" }),
    );
    expect(fakeEmbeddings.issues.map((issue) => issue.path)).toEqual(["EMBEDDINGS_PROVIDER"]);
  });

  it("requires fake providers in test and rejects real providers", () => {
    const config = parseConfig(envWith({ APP_ENV: "test" }));
    expect(config.llm.provider).toBe("fake");
    expect(config.embeddings.provider).toBe("fake");

    const error = expectConfigError(
      envWith({
        APP_ENV: "test",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
      }),
    );
    expect(error.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["LLM_PROVIDER", "EMBEDDINGS_PROVIDER"]),
    );
  });

  it("accepts local embeddings in production with flags off and no provider keys", () => {
    const config = parseConfig(
      envWith({
        APP_ENV: "production",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
      }),
    );

    expect(config.appEnv).toBe("production");
    expect(config.llm.provider).toBe("openrouter");
    expect(config.embeddings.provider).toBe("local");
    expect(config.llm.apiKeyDemo).toBeUndefined();
    expect(config.flags).toEqual({
      generationEnabled: false,
      demoKeyEnabled: false,
      byokEnabled: false,
      adminIngestEnabled: false,
    });
  });

  it("does not require OPENROUTER_API_KEY_EMBEDDINGS or an openrouter embeddings provider", () => {
    const config = parseConfig(
      envWith({
        APP_ENV: "production",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
        OPENROUTER_API_KEY_EMBEDDINGS: "embeddings-sentinel-not-used",
      }),
    );
    expect(config.embeddings.provider).toBe("local");
    expect(JSON.stringify(config)).not.toContain("embeddings-sentinel-not-used");

    const error = expectConfigError(envWith({ EMBEDDINGS_PROVIDER: "openrouter" }));
    expect(error.issues.map((issue) => issue.path)).toEqual(["EMBEDDINGS_PROVIDER"]);
  });

  it("validates CHUNK_SIZE and CHUNK_OVERLAP bounds and ordering", () => {
    expect(parseConfig(envWith({ CHUNK_OVERLAP: "0" })).ingestion).toEqual({
      chunkSize: 500,
      chunkOverlap: 0,
    });
    expect(parseConfig(envWith({ CHUNK_OVERLAP: "499" })).ingestion).toEqual({
      chunkSize: 500,
      chunkOverlap: 499,
    });
    expect(parseConfig(envWith({ CHUNK_SIZE: "1", CHUNK_OVERLAP: "0" })).ingestion).toEqual({
      chunkSize: 1,
      chunkOverlap: 0,
    });
    expect(parseConfig(envWith({ CHUNK_SIZE: "100", CHUNK_OVERLAP: "99" })).ingestion).toEqual({
      chunkSize: 100,
      chunkOverlap: 99,
    });
    expect(parseConfig(envWith({ CHUNK_SIZE: "501" })).ingestion).toEqual({
      chunkSize: 501,
      chunkOverlap: 75,
    });

    for (const value of ["0", "-1", "1.5", "abc", "", " 500", "+500", "1e3"]) {
      const error = expectConfigError(envWith({ CHUNK_SIZE: value }));
      expect(error.issues.map((issue) => issue.path)).toEqual(["CHUNK_SIZE"]);
    }

    for (const value of ["-1", "1.5", "abc", "", " 75", "+75"]) {
      const error = expectConfigError(envWith({ CHUNK_OVERLAP: value }));
      expect(error.issues.map((issue) => issue.path)).toEqual(["CHUNK_OVERLAP"]);
    }

    for (const overlap of ["100", "101"]) {
      const error = expectConfigError(envWith({ CHUNK_SIZE: "100", CHUNK_OVERLAP: overlap }));
      expect(error.issues.map((issue) => issue.path)).toEqual(["CHUNK_OVERLAP"]);
      expect(error.issues[0]?.message).toBe("CHUNK_OVERLAP must be less than CHUNK_SIZE");
    }
  });

  it("validates TOP_K, timeout, MAX_TICKETS and MAX_OUTPUT_TOKENS bounds", () => {
    expect(parseConfig(envWith({ TOP_K: "1" })).retrieval.topK).toBe(1);
    expect(parseConfig(envWith({ TOP_K: "100" })).retrieval.topK).toBe(100);
    expect(parseConfig(envWith({ LLM_TIMEOUT_MS: "1" })).llm.timeoutMs).toBe(1);
    expect(parseConfig(envWith({ EMBEDDINGS_TIMEOUT_MS: "1" })).embeddings.timeoutMs).toBe(1);
    expect(parseConfig(envWith({ MAX_TICKETS: "1" })).generation.maxTickets).toBe(1);
    expect(parseConfig(envWith({ MAX_TICKETS: "8" })).generation.maxTickets).toBe(8);
    expect(parseConfig(envWith({ MAX_OUTPUT_TOKENS: "1" })).llm.maxOutputTokens).toBe(1);
    expect(parseConfig(envWith({ MAX_OUTPUT_TOKENS: "3500" })).llm.maxOutputTokens).toBe(3500);

    const invalidCases: readonly (readonly [string, readonly string[]])[] = [
      ["TOP_K", ["0", "-1", "1.5", "abc", "", " 5"]],
      ["LLM_TIMEOUT_MS", ["0", "-1", "1.5", "abc", "", " 45000"]],
      ["EMBEDDINGS_TIMEOUT_MS", ["0", "-1", "1.5", "abc", "", " 10000"]],
      ["MAX_TICKETS", ["0", "9", "-1", "1.5", "abc", ""]],
      ["MAX_OUTPUT_TOKENS", ["0", "3501", "-1", "1.5", "abc", ""]],
    ];

    for (const [key, values] of invalidCases) {
      for (const value of values) {
        const error = expectConfigError(envWith({ [key]: value }));
        expect(error.issues.map((issue) => issue.path)).toEqual([key]);
      }
    }
  });

  it("treats LLM_REASONING_MAX_TOKENS as optional and validates a positive safe integer", () => {
    for (const source of [
      envWith({}),
      envWith({ LLM_REASONING_MAX_TOKENS: "" }),
      envWith({ LLM_REASONING_MAX_TOKENS: "   " }),
    ]) {
      const config = parseConfig(source);
      expect("reasoningMaxTokens" in config.llm).toBe(false);
      expect(config.llm).toEqual({
        provider: "fake",
        model: "google/gemma-4-26b-a4b-it:free",
        apiKeyDemo: undefined,
        timeoutMs: 45000,
        maxOutputTokens: 3500,
      });
    }

    expect(parseConfig(envWith({ LLM_REASONING_MAX_TOKENS: "1" })).llm.reasoningMaxTokens).toBe(1);
    expect(parseConfig(envWith({ LLM_REASONING_MAX_TOKENS: "64" })).llm.reasoningMaxTokens).toBe(
      64,
    );
    expect(
      parseConfig(envWith({ LLM_REASONING_MAX_TOKENS: String(Number.MAX_SAFE_INTEGER) })).llm
        .reasoningMaxTokens,
    ).toBe(Number.MAX_SAFE_INTEGER);

    const invalidValues = [
      "0",
      "-1",
      "1.5",
      "abc",
      " 64",
      "64 ",
      "+64",
      "1e2",
      "9007199254740992",
      "99999999999999999999",
      "REASONING_SENTINEL_INVALID",
    ];
    for (const value of invalidValues) {
      const error = expectConfigError(envWith({ LLM_REASONING_MAX_TOKENS: value }));
      expect(error.issues.map((issue) => issue.path)).toEqual(["LLM_REASONING_MAX_TOKENS"]);
      expect(error.issues[0]?.message).toBe(
        "LLM_REASONING_MAX_TOKENS must be a positive safe integer",
      );
      if (value.trim().length > 0) {
        expectNoLeak(error, value);
      }
    }
  });

  it("caps LLM_TIMEOUT_MS and EMBEDDINGS_TIMEOUT_MS at the 32-bit timer maximum", () => {
    expect(parseConfig(envWith({ LLM_TIMEOUT_MS: "2147483647" })).llm.timeoutMs).toBe(
      2_147_483_647,
    );
    expect(parseConfig(envWith({ EMBEDDINGS_TIMEOUT_MS: "2147483647" })).embeddings.timeoutMs).toBe(
      2_147_483_647,
    );

    const invalidCases: readonly (readonly [string, readonly string[]])[] = [
      ["LLM_TIMEOUT_MS", ["2147483648", "3000000000", "9007199254740992", "99999999999999999999"]],
      [
        "EMBEDDINGS_TIMEOUT_MS",
        ["2147483648", "3000000000", "9007199254740992", "99999999999999999999"],
      ],
    ];
    for (const [key, values] of invalidCases) {
      for (const value of values) {
        const error = expectConfigError(envWith({ [key]: value }));
        expect(error.issues.map((issue) => issue.path)).toEqual([key]);
        expect(error.issues[0]?.message).toBe(`${key} must be an integer between 1 and 2147483647`);
      }
    }
  });

  it("treats ADMIN_INGEST_TOKEN as optional, trimmed and required when admin is enabled", () => {
    expect(parseConfig(envWith({})).admin.token).toBeUndefined();
    expect(parseConfig(envWith({ ADMIN_INGEST_TOKEN: "" })).admin.token).toBeUndefined();
    expect(parseConfig(envWith({ ADMIN_INGEST_TOKEN: "   " })).admin.token).toBeUndefined();
    expect(parseConfig(envWith({ ADMIN_INGEST_TOKEN: " admin-token " })).admin.token).toBe(
      "admin-token",
    );

    const trimmed = parseConfig(
      envWith({ ADMIN_INGEST_ENABLED: "true", ADMIN_INGEST_TOKEN: " admin-token " }),
    );
    expect(trimmed.flags.adminIngestEnabled).toBe(true);
    expect(trimmed.admin.token).toBe("admin-token");

    for (const source of [
      envWith({ ADMIN_INGEST_ENABLED: "true" }),
      envWith({ ADMIN_INGEST_ENABLED: "true", ADMIN_INGEST_TOKEN: "   " }),
    ]) {
      const error = expectConfigError(source);
      expect(error.issues.map((issue) => issue.path)).toEqual(["ADMIN_INGEST_TOKEN"]);
    }
  });

  it("rejects ADMIN_INGEST_TOKEN containing whitespace without leaking it", () => {
    expect(parseConfig(envWith({ ADMIN_INGEST_TOKEN: " admin-token " })).admin.token).toBe(
      "admin-token",
    );

    for (const value of ["admin token", "admin\ttoken", "admin\ntoken", " admin token "]) {
      for (const source of [
        envWith({ ADMIN_INGEST_TOKEN: value }),
        envWith({ ADMIN_INGEST_ENABLED: "true", ADMIN_INGEST_TOKEN: value }),
      ]) {
        const error = expectConfigError(source);
        expect(error.issues.map((issue) => issue.path)).toEqual(["ADMIN_INGEST_TOKEN"]);
        for (const issue of error.issues) {
          expect(issue.message.length).toBeGreaterThan(0);
        }
        expectNoLeak(error, value);
      }
    }
  });

  it("requires OPENROUTER_API_KEY_DEMO only when generation is enabled with openrouter", () => {
    const enabledWithKey = parseConfig(
      envWith({
        APP_ENV: "staging",
        GENERATION_ENABLED: "true",
        LLM_PROVIDER: "openrouter",
        OPENROUTER_API_KEY_DEMO: "demo-key-placeholder",
      }),
    );
    expect(enabledWithKey.flags.generationEnabled).toBe(true);
    expect(enabledWithKey.llm.apiKeyDemo).toBe("demo-key-placeholder");

    for (const keyValue of [undefined, "", "   "]) {
      const error = expectConfigError(
        envWith({
          APP_ENV: "staging",
          GENERATION_ENABLED: "true",
          LLM_PROVIDER: "openrouter",
          OPENROUTER_API_KEY_DEMO: keyValue,
        }),
      );
      expect(error.issues.map((issue) => issue.path)).toEqual(["OPENROUTER_API_KEY_DEMO"]);
    }

    const disabled = parseConfig(envWith({ LLM_PROVIDER: "openrouter" }));
    expect(disabled.flags.generationEnabled).toBe(false);
    expect(disabled.llm.apiKeyDemo).toBeUndefined();

    const fakeLlm = parseConfig(envWith({ GENERATION_ENABLED: "true", LLM_PROVIDER: "fake" }));
    expect(fakeLlm.llm.apiKeyDemo).toBeUndefined();

    const embeddingsKeySentinel = "embeddings-key-sentinel-not-used";
    const embeddingsKeyError = expectConfigError(
      envWith({
        APP_ENV: "staging",
        GENERATION_ENABLED: "true",
        LLM_PROVIDER: "openrouter",
        OPENROUTER_API_KEY_EMBEDDINGS: embeddingsKeySentinel,
      }),
    );
    expect(embeddingsKeyError.issues.map((issue) => issue.path)).toEqual([
      "OPENROUTER_API_KEY_DEMO",
    ]);
    expectNoLeak(embeddingsKeyError, embeddingsKeySentinel);

    const productionWithKey = parseConfig(
      envWith({
        APP_ENV: "production",
        GENERATION_ENABLED: "true",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
        OPENROUTER_API_KEY_DEMO: "demo-key-placeholder",
      }),
    );
    expect(productionWithKey.llm.apiKeyDemo).toBe("demo-key-placeholder");

    const productionWithoutKey = expectConfigError(
      envWith({
        APP_ENV: "production",
        GENERATION_ENABLED: "true",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
      }),
    );
    expect(productionWithoutKey.issues.map((issue) => issue.path)).toEqual([
      "OPENROUTER_API_KEY_DEMO",
    ]);
  });

  it("forbids enabling admin ingest in production without leaking the token", () => {
    const tokenSentinel = "SENTINEL_ADMIN_TOKEN_PRODUCTION_6b9d";
    const error = expectConfigError(
      envWith({
        APP_ENV: "production",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
        ADMIN_INGEST_ENABLED: "true",
        ADMIN_INGEST_TOKEN: tokenSentinel,
      }),
    );
    expect(error.issues.map((issue) => issue.path)).toEqual(["ADMIN_INGEST_ENABLED"]);
    expectNoLeak(error, tokenSentinel);

    const disabled = parseConfig(
      envWith({
        APP_ENV: "production",
        LLM_PROVIDER: "openrouter",
        EMBEDDINGS_PROVIDER: "local",
      }),
    );
    expect(disabled.appEnv).toBe("production");
    expect(disabled.flags.adminIngestEnabled).toBe(false);
  });

  it("treats empty OPENROUTER_API_KEY_DEMO as absent", () => {
    expect(parseConfig(envWith({ OPENROUTER_API_KEY_DEMO: "" })).llm.apiKeyDemo).toBeUndefined();
    expect(parseConfig(envWith({ OPENROUTER_API_KEY_DEMO: "   " })).llm.apiKeyDemo).toBeUndefined();
    expect(
      parseConfig(envWith({ OPENROUTER_API_KEY_DEMO: "demo-key-placeholder" })).llm.apiKeyDemo,
    ).toBe("demo-key-placeholder");
  });

  it("normalizes WEB_ORIGIN and rejects wildcards, paths, queries, hashes and userinfo", () => {
    const config = parseConfig(
      envWith({ WEB_ORIGIN: "http://localhost:3000/, https://example.com " }),
    );
    expect(config.webOrigins).toEqual(["http://localhost:3000", "https://example.com"]);

    for (const value of [
      "*",
      "http://*.example.com",
      "https://example.com/path",
      "https://example.com?query=1",
      "https://example.com#fragment",
      "ftp://example.com",
      "http://user@example.com",
      "http://localhost:3000,,https://example.com",
      "https://example.com:bad-port",
    ]) {
      const error = expectConfigError(envWith({ WEB_ORIGIN: value }));
      expect(error.issues.map((issue) => issue.path)).toEqual(["WEB_ORIGIN"]);
    }
  });

  it("validates DATABASE_URL and DIRECT_URL syntax only", () => {
    const config = parseConfig(
      envWith({
        DATABASE_URL: "postgres://brief_a_tickets:placeholder@localhost:5432/brief_a_tickets",
        DIRECT_URL:
          "postgresql://brief_a_tickets:placeholder@localhost:5432/brief_a_tickets?sslmode=require",
      }),
    );
    expect(config.database.url).toContain("postgres://");
    expect(config.database.directUrl).toContain("postgresql://");

    const error = expectConfigError(
      envWith({
        DATABASE_URL: "mysql://brief_a_tickets:placeholder@localhost:3306/brief_a_tickets",
        DIRECT_URL: "not-a-url-SENTINEL",
      }),
    );
    expect(error.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["DATABASE_URL", "DIRECT_URL"]),
    );
    expectNoLeak(error, "not-a-url-SENTINEL");
  });
});

describe("provideAppConfig", () => {
  it("freezes the config and provides it under APP_CONFIG", () => {
    const config = parseConfig(envWith({}));
    const provider = provideAppConfig(config) as { provide: unknown; useValue: AppConfig };

    expect(provider.provide).toBe(APP_CONFIG);
    expect(provider.useValue).toBe(config);
    expect(Object.isFrozen(provider.useValue)).toBe(true);
    expect(Object.isFrozen(provider.useValue.flags)).toBe(true);
    expect(Object.isFrozen(provider.useValue.llm)).toBe(true);
    expect(Object.isFrozen(provider.useValue.embeddings)).toBe(true);
    expect(Object.isFrozen(provider.useValue.ingestion)).toBe(true);
    expect(Object.isFrozen(provider.useValue.retrieval)).toBe(true);
    expect(Object.isFrozen(provider.useValue.generation)).toBe(true);
    expect(Object.isFrozen(provider.useValue.admin)).toBe(true);
    expect(Object.isFrozen(provider.useValue.database)).toBe(true);
    expect(Object.isFrozen(provider.useValue.webOrigins)).toBe(true);
  });
});
