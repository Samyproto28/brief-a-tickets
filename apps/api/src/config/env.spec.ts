import { describe, expect, it } from "vitest";
import {
  APP_CONFIG,
  ConfigValidationError,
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
      },
      embeddings: { provider: "fake" },
      webOrigins: ["http://localhost:3000"],
      database: { url: DATABASE_URL, directUrl: DIRECT_URL },
    });
    expect(config.llm.apiKeyDemo).toBeUndefined();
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
        OPENROUTER_API_KEY_DEMO: "demo-key-placeholder",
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
    });
    expect(config.embeddings).toEqual({ provider: "local" });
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
    const error = expectConfigError(
      envWith({
        APP_ENV: `invalid-${sentinel}`,
        PORT: sentinel,
        GENERATION_ENABLED: sentinel,
        LLM_PROVIDER: sentinel,
        EMBEDDINGS_PROVIDER: sentinel,
        LLM_MODEL: "   ",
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
        "WEB_ORIGIN",
        "DATABASE_URL",
        "DIRECT_URL",
      ]),
    );
    for (const issue of error.issues) {
      expect(issue.message.length).toBeGreaterThan(0);
    }
    expectNoLeak(error, sentinel);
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
    expect(Object.isFrozen(provider.useValue.database)).toBe(true);
    expect(Object.isFrozen(provider.useValue.webOrigins)).toBe(true);
  });
});
