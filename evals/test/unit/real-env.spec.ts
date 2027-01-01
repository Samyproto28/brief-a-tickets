import { describe, expect, it } from "vitest";
import { resolvePricing } from "../../src/budget/index.js";
import {
  RealEnvError,
  readRealEvalEnv,
  type RealEnvErrorCode,
  type RealEnvSource,
} from "../../src/config/real-env.js";

const DB_USER = ["eval", "user", "sentinel", "1"].join("_");
const DB_PASSWORD = ["db", "pass", "sentinel", "7c2e"].join("_");
const DB_URL = ["postgres", "://", DB_USER, ":", DB_PASSWORD, "@", "db.example.test", "/eval"].join(
  "",
);
const API_KEY = ["harmless", "api", "key", "sentinel", "4f9a"].join("_");
const FREE_MODEL = "test/free-model:free";
const PAID_MODEL = "test/paid-model";
const PRICE_INPUT_KEY = "EVAL_LLM_PRICE_INPUT_PER_MTOK";
const PRICE_OUTPUT_KEY = "EVAL_LLM_PRICE_OUTPUT_PER_MTOK";
const REASONING_KEY = "EVAL_LLM_REASONING_MAX_TOKENS";

function readEnv(model: string, env: RealEnvSource) {
  return readRealEvalEnv({ model, env });
}

function expectEnvError(
  action: () => unknown,
  code: RealEnvErrorCode,
  forbidden: readonly string[] = [],
): RealEnvError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(RealEnvError);
    if (!(error instanceof RealEnvError)) {
      throw error;
    }
    expect(error.name).toBe("RealEnvError");
    expect(error.code).toBe(code);
    expect(error.message.length).toBeGreaterThan(0);
    expect(error.cause).toBeUndefined();
    const text = `${error.message}\n${error.stack ?? ""}\n${JSON.stringify(error)}`;
    for (const value of forbidden) {
      if (value.trim().length > 0) {
        expect(text).not.toContain(value);
      }
    }
    return error;
  }
  throw new Error("Expected real env validation to fail");
}

function baseEnv(overrides: RealEnvSource = {}): RealEnvSource {
  return {
    EVAL_DATABASE_URL: DB_URL,
    OPENROUTER_API_KEY_EVALS: API_KEY,
    ...overrides,
  };
}

describe("readRealEvalEnv", () => {
  it("reads the dedicated evaluation database URL, API key and free pricing", () => {
    const result = readEnv(FREE_MODEL, {
      ...baseEnv(),
      EVAL_LLM_PRICE_INPUT_PER_MTOK: "invalid-but-ignored-free",
      LLM_PRICE_INPUT_PER_MTOK: "product-ignored",
    });

    expect(result).toEqual({
      databaseUrl: DB_URL,
      apiKey: API_KEY,
      pricing: resolvePricing({ model: FREE_MODEL, env: {} }),
    });
    expect(result.pricing.isFree).toBe(true);
    expect(result.pricing.inputNanoUsdPerMtok).toBe(0n);
    expect(result.pricing.outputNanoUsdPerMtok).toBe(0n);
  });

  it("trims the required evaluation API key and accepts postgresql URLs", () => {
    const postgresqlUrl = [
      "postgresql",
      "://",
      DB_USER,
      ":",
      DB_PASSWORD,
      "@db.example.test/eval",
    ].join("");
    const result = readEnv(PAID_MODEL, {
      EVAL_DATABASE_URL: postgresqlUrl,
      OPENROUTER_API_KEY_EVALS: `  ${API_KEY}  `,
      [PRICE_INPUT_KEY]: "0.5",
      [PRICE_OUTPUT_KEY]: "1.25",
    });

    expect(result.databaseUrl).toBe(postgresqlUrl);
    expect(result.apiKey).toBe(API_KEY);
    expect(result.pricing).toEqual(
      resolvePricing({
        model: PAID_MODEL,
        env: {
          [PRICE_INPUT_KEY]: "0.5",
          [PRICE_OUTPUT_KEY]: "1.25",
        },
      }),
    );
    expect(result.pricing.inputUsdPerMtok).toBe("0.5");
    expect(result.pricing.outputUsdPerMtok).toBe("1.25");
  });

  it("fails closed without falling back to DATABASE_URL or DIRECT_URL", () => {
    expectEnvError(
      () =>
        readEnv(FREE_MODEL, {
          DATABASE_URL: DB_URL,
          DIRECT_URL: DB_URL,
          OPENROUTER_API_KEY_EVALS: API_KEY,
        }),
      "database_url_missing",
      [DB_PASSWORD, DB_URL],
    );

    expectEnvError(
      () =>
        readEnv(FREE_MODEL, {
          EVAL_DATABASE_URL: "not-a-postgres-url",
          DATABASE_URL: DB_URL,
          DIRECT_URL: DB_URL,
          OPENROUTER_API_KEY_EVALS: API_KEY,
        }),
      "database_url_invalid",
      [DB_PASSWORD],
    );
  });

  it("rejects missing, blank or whitespace-only evaluation API keys without demo fallback", () => {
    expectEnvError(
      () =>
        readEnv(FREE_MODEL, {
          EVAL_DATABASE_URL: DB_URL,
          OPENROUTER_API_KEY_DEMO: API_KEY,
        }),
      "api_key_missing",
      [API_KEY],
    );

    for (const blank of ["", "   ", "\t\n"]) {
      expectEnvError(
        () =>
          readEnv(FREE_MODEL, {
            EVAL_DATABASE_URL: DB_URL,
            OPENROUTER_API_KEY_EVALS: blank,
            OPENROUTER_API_KEY_DEMO: API_KEY,
          }),
        "api_key_missing",
        [API_KEY],
      );
    }
  });

  it("rejects invalid database URLs without echoing credentials or URL values", () => {
    const invalidUrls = [
      "",
      "   ",
      `not-a-url ${DB_PASSWORD}`,
      `http://${DB_USER}:${DB_PASSWORD}@db.example.test/eval`,
      `mysql://${DB_USER}:${DB_PASSWORD}@db.example.test/eval`,
      `postgres://${DB_USER}:${DB_PASSWORD}@/eval`,
      `postgres://`,
      ` postgres://${DB_USER}:${DB_PASSWORD}@db.example.test/eval`,
      `postgres://${DB_USER}:${DB_PASSWORD}@db.example.test/eval `,
      `postgres://${DB_USER}:${DB_PASSWORD}@db.example.test/eval\n`,
      `postgres://${DB_USER}:${DB_PASSWORD}@db.example.test/eval\0`,
    ];

    for (const url of invalidUrls) {
      const code = url.trim().length === 0 ? "database_url_missing" : "database_url_invalid";
      expectEnvError(
        () =>
          readEnv(FREE_MODEL, {
            EVAL_DATABASE_URL: url,
            OPENROUTER_API_KEY_EVALS: API_KEY,
          }),
        code,
        [DB_PASSWORD, DB_USER, "sentinel", "mysql", "db.example.test"],
      );
    }
  });

  it("fails closed on missing or invalid prices for non-free models", () => {
    for (const env of [
      baseEnv(),
      baseEnv({ [PRICE_INPUT_KEY]: "1" }),
      baseEnv({ [PRICE_OUTPUT_KEY]: "2" }),
      baseEnv({ [PRICE_INPUT_KEY]: undefined, [PRICE_OUTPUT_KEY]: "2" }),
      baseEnv({ [PRICE_INPUT_KEY]: "1", [PRICE_OUTPUT_KEY]: undefined }),
    ]) {
      expectEnvError(() => readEnv(PAID_MODEL, env), "pricing_missing");
    }

    const invalidValues = [
      "",
      " ",
      " 1",
      "1 ",
      "+1",
      "-1",
      "1e-6",
      "0.1234567890",
      "1.",
      ".5",
      "abc",
      "NaN",
      "Infinity",
      "1,5",
      "PRICE_SENTINEL_INVALID",
    ];
    for (const invalid of invalidValues) {
      for (const env of [
        baseEnv({ [PRICE_INPUT_KEY]: invalid, [PRICE_OUTPUT_KEY]: "1" }),
        baseEnv({ [PRICE_INPUT_KEY]: "1", [PRICE_OUTPUT_KEY]: invalid }),
      ]) {
        expectEnvError(() => readEnv(PAID_MODEL, env), "pricing_invalid", [
          "PRICE_SENTINEL_INVALID",
          invalid,
        ]);
      }
    }
  });

  it("reads optional EVAL_LLM_REASONING_MAX_TOKENS and rejects invalid values without echo", () => {
    for (const source of [
      baseEnv(),
      baseEnv({ [REASONING_KEY]: undefined }),
      baseEnv({ [REASONING_KEY]: "" }),
    ]) {
      const result = readEnv(FREE_MODEL, source);
      expect("reasoningMaxTokens" in result).toBe(false);
      expect(result).toEqual({
        databaseUrl: DB_URL,
        apiKey: API_KEY,
        pricing: resolvePricing({ model: FREE_MODEL, env: {} }),
      });
    }

    expect(readEnv(FREE_MODEL, baseEnv({ [REASONING_KEY]: "1" })).reasoningMaxTokens).toBe(1);
    expect(readEnv(FREE_MODEL, baseEnv({ [REASONING_KEY]: "64" })).reasoningMaxTokens).toBe(64);
    expect(
      readEnv(FREE_MODEL, baseEnv({ [REASONING_KEY]: String(Number.MAX_SAFE_INTEGER) }))
        .reasoningMaxTokens,
    ).toBe(Number.MAX_SAFE_INTEGER);

    const invalidValues = [
      " ",
      " 64",
      "64 ",
      "+64",
      "-1",
      "0",
      "1.5",
      "1e2",
      "abc",
      "9007199254740992",
      "99999999999999999999",
      "REASONING_SENTINEL_INVALID",
    ];
    for (const invalid of invalidValues) {
      const error = expectEnvError(
        () => readEnv(FREE_MODEL, baseEnv({ [REASONING_KEY]: invalid })),
        "reasoning_max_tokens_invalid",
      );
      expect(error.message).toBe("EVAL_LLM_REASONING_MAX_TOKENS must be a positive safe integer");
    }
    expectEnvError(
      () => readEnv(FREE_MODEL, baseEnv({ [REASONING_KEY]: "REASONING_SENTINEL_INVALID" })),
      "reasoning_max_tokens_invalid",
      ["REASONING_SENTINEL_INVALID"],
    );
  });

  it("validates env errors in documented precedence order", () => {
    expectEnvError(
      () => readEnv(PAID_MODEL, { [REASONING_KEY]: "0", OPENROUTER_API_KEY_EVALS: API_KEY }),
      "database_url_missing",
    );
    expectEnvError(
      () => readEnv(PAID_MODEL, { EVAL_DATABASE_URL: DB_URL, [REASONING_KEY]: "0" }),
      "api_key_missing",
    );
    expectEnvError(
      () => readEnv(PAID_MODEL, baseEnv({ [REASONING_KEY]: "0" })),
      "reasoning_max_tokens_invalid",
    );
  });

  it("reads only EVAL_* keys and ignores product flags, demo keys and product prices", () => {
    const productEnv: RealEnvSource = {
      ...baseEnv(),
      DATABASE_URL: ["postgres", "://", "product", ":product_pass@prod.test/main"].join(""),
      DIRECT_URL: ["postgres", "://", "product", ":product_pass@prod.test/main"].join(""),
      OPENROUTER_API_KEY_DEMO: ["demo", "key", "sentinel"].join("_"),
      LLM_PRICE_INPUT_PER_MTOK: "99",
      LLM_PRICE_OUTPUT_PER_MTOK: "99",
      LLM_REASONING_MAX_TOKENS: "99",
      GENERATION_ENABLED: "true",
      DEMO_KEY_ENABLED: "true",
      BYOK_ENABLED: "true",
      ADMIN_INGEST_ENABLED: "true",
      [PRICE_INPUT_KEY]: "0.25",
      [PRICE_OUTPUT_KEY]: "0.75",
    };

    const result = readEnv(PAID_MODEL, productEnv);
    expect(result.databaseUrl).toBe(DB_URL);
    expect(result.apiKey).toBe(API_KEY);
    expect(result.pricing.inputUsdPerMtok).toBe("0.25");
    expect(result.pricing.outputUsdPerMtok).toBe("0.75");
    expect("reasoningMaxTokens" in result).toBe(false);

    expectEnvError(
      () =>
        readEnv(PAID_MODEL, {
          ...baseEnv(),
          LLM_PRICE_INPUT_PER_MTOK: "1",
          LLM_PRICE_OUTPUT_PER_MTOK: "2",
        }),
      "pricing_missing",
    );
  });

  it("accesses exactly the allowed environment keys through the passed env object", () => {
    const source = baseEnv({
      EVAL_LLM_PRICE_INPUT_PER_MTOK: "1",
      EVAL_LLM_PRICE_OUTPUT_PER_MTOK: "2",
      EVAL_LLM_REASONING_MAX_TOKENS: "64",
      DATABASE_URL: DB_URL,
      OPENROUTER_API_KEY_DEMO: API_KEY,
      LLM_PRICE_INPUT_PER_MTOK: "99",
      LLM_REASONING_MAX_TOKENS: "99",
    });
    const accessed: string[] = [];
    const proxy = new Proxy(source, {
      get(target, property, receiver) {
        if (typeof property === "string") {
          accessed.push(property);
        }
        return Reflect.get(target, property, receiver);
      },
    });

    readEnv(FREE_MODEL, proxy);
    expect([...new Set(accessed)].sort()).toEqual([
      "EVAL_DATABASE_URL",
      "EVAL_LLM_REASONING_MAX_TOKENS",
      "OPENROUTER_API_KEY_EVALS",
    ]);

    accessed.length = 0;
    readEnv(PAID_MODEL, proxy);
    expect([...new Set(accessed)].sort()).toEqual([
      "EVAL_DATABASE_URL",
      "EVAL_LLM_PRICE_INPUT_PER_MTOK",
      "EVAL_LLM_PRICE_OUTPUT_PER_MTOK",
      "EVAL_LLM_REASONING_MAX_TOKENS",
      "OPENROUTER_API_KEY_EVALS",
    ]);
    expect(accessed).not.toContain("LLM_REASONING_MAX_TOKENS");
    expect(accessed).not.toContain("OPENROUTER_API_KEY_DEMO");
  });

  it("does not read process.env when no env values are supplied", () => {
    const keys = [
      "EVAL_DATABASE_URL",
      "OPENROUTER_API_KEY_EVALS",
      PRICE_INPUT_KEY,
      PRICE_OUTPUT_KEY,
      REASONING_KEY,
    ] as const;
    const previous = new Map<string, string | undefined>();
    for (const key of keys) {
      previous.set(key, process.env[key]);
      process.env[key] =
        key === "EVAL_DATABASE_URL" ? DB_URL : key === "OPENROUTER_API_KEY_EVALS" ? API_KEY : "1";
    }
    try {
      expectEnvError(() => readEnv(FREE_MODEL, {}), "database_url_missing", [DB_PASSWORD]);
      expectEnvError(() => readEnv(FREE_MODEL, { EVAL_DATABASE_URL: DB_URL }), "api_key_missing", [
        API_KEY,
      ]);
      expectEnvError(
        () =>
          readEnv(PAID_MODEL, {
            EVAL_DATABASE_URL: DB_URL,
            OPENROUTER_API_KEY_EVALS: API_KEY,
          }),
        "pricing_missing",
        [DB_PASSWORD],
      );
    } finally {
      for (const key of keys) {
        const oldValue = previous.get(key);
        if (oldValue === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = oldValue;
        }
      }
    }
  });

  it("rejects non-object environment sources with a static error", () => {
    expectEnvError(
      () => readRealEvalEnv({ model: FREE_MODEL, env: null as unknown as RealEnvSource }),
      "invalid_env",
    );
    expectEnvError(
      () => readRealEvalEnv({ model: FREE_MODEL, env: [] as unknown as RealEnvSource }),
      "invalid_env",
    );
  });
});
