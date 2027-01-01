import { z } from "zod";

export type EnvSource = Record<string, string | undefined>;
type AppEnv = "local" | "test" | "staging" | "production";
type LlmProvider = "fake" | "openrouter";
type EmbeddingsProvider = "fake" | "local";

interface FeatureFlags {
  readonly generationEnabled: boolean;
  readonly demoKeyEnabled: boolean;
  readonly byokEnabled: boolean;
  readonly adminIngestEnabled: boolean;
}

export interface AppConfig {
  readonly appEnv: AppEnv;
  readonly port: number;
  readonly flags: FeatureFlags;
  readonly llm: {
    readonly provider: LlmProvider;
    readonly model: string;
    readonly apiKeyDemo: string | undefined;
    readonly timeoutMs: number;
    readonly maxOutputTokens: number;
    readonly reasoningMaxTokens?: number;
  };
  readonly embeddings: {
    readonly provider: EmbeddingsProvider;
    readonly timeoutMs: number;
  };
  readonly ingestion: {
    readonly chunkSize: number;
    readonly chunkOverlap: number;
  };
  readonly retrieval: {
    readonly topK: number;
  };
  readonly generation: {
    readonly maxTickets: number;
  };
  readonly admin: {
    readonly token: string | undefined;
  };
  readonly webOrigins: readonly string[];
  readonly database: {
    readonly url: string;
    readonly directUrl: string;
  };
}

interface ConfigIssue {
  readonly path: string;
  readonly message: string;
}

export class ConfigValidationError extends Error {
  readonly issues: readonly ConfigIssue[];

  constructor(issues: readonly ConfigIssue[]) {
    super("Invalid environment configuration");
    this.name = "ConfigValidationError";
    this.issues = issues;
  }
}

export const GENERATION_DEFAULTS = {
  llmModel: "google/gemma-4-26b-a4b-it:free",
  chunkSize: 500,
  chunkOverlap: 75,
  topK: 5,
  maxTickets: 8,
  maxOutputTokens: 3500,
  llmTimeoutMs: 45000,
  embeddingsTimeoutMs: 10000,
} as const;

const DEFAULT_PORT = 3001;
const MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER;
const MAX_TIMER_MS = 2_147_483_647;
const PORT_ERROR = "PORT must be an integer between 1 and 65535";
const BOOLEAN_ERROR = "Boolean flags must be 'true' or 'false'";
const CHUNK_SIZE_ERROR = "CHUNK_SIZE must be a positive integer";
const CHUNK_OVERLAP_ERROR = "CHUNK_OVERLAP must be an integer greater than or equal to 0";
const CHUNK_OVERLAP_RANGE_ERROR = "CHUNK_OVERLAP must be less than CHUNK_SIZE";
const TOP_K_ERROR = "TOP_K must be a positive integer";
const LLM_TIMEOUT_MS_ERROR = "LLM_TIMEOUT_MS must be an integer between 1 and 2147483647";
const EMBEDDINGS_TIMEOUT_MS_ERROR =
  "EMBEDDINGS_TIMEOUT_MS must be an integer between 1 and 2147483647";
const MAX_TICKETS_ERROR = "MAX_TICKETS must be an integer between 1 and 8";
const MAX_OUTPUT_TOKENS_ERROR = "MAX_OUTPUT_TOKENS must be an integer between 1 and 3500";
const LLM_REASONING_MAX_TOKENS_ERROR = "LLM_REASONING_MAX_TOKENS must be a positive safe integer";
const ADMIN_INGEST_TOKEN_ERROR = "ADMIN_INGEST_TOKEN must be a string";
const ADMIN_INGEST_TOKEN_WHITESPACE_ERROR = "ADMIN_INGEST_TOKEN must not contain whitespace";
const WHITESPACE_PATTERN = /\s/;
const WEB_ORIGIN_ERROR =
  "WEB_ORIGIN must contain one or more exact http(s) origins without wildcards, paths, queries, or fragments";

const appEnvSchema = z
  .enum(["local", "test", "staging", "production"], {
    error: "APP_ENV must be local, test, staging, or production",
  })
  .default("local");

function integerEnvSchema(options: {
  readonly defaultValue: number;
  readonly min: number;
  readonly max: number;
  readonly message: string;
}) {
  return z
    .string({ error: options.message })
    .default(String(options.defaultValue))
    .refine(
      (value) => {
        if (!/^\d+$/.test(value)) {
          return false;
        }
        const parsed = Number(value);
        return Number.isSafeInteger(parsed) && parsed >= options.min && parsed <= options.max;
      },
      { message: options.message },
    )
    .transform((value) => Number(value));
}

const portSchema = integerEnvSchema({
  defaultValue: DEFAULT_PORT,
  min: 1,
  max: 65535,
  message: PORT_ERROR,
});

const booleanFlagSchema = z
  .enum(["true", "false"], { error: BOOLEAN_ERROR })
  .default("false")
  .transform((value) => value === "true");

const llmProviderSchema = z
  .enum(["fake", "openrouter"], { error: "LLM_PROVIDER must be fake or openrouter" })
  .default("fake");

const embeddingsProviderSchema = z
  .enum(["fake", "local"], { error: "EMBEDDINGS_PROVIDER must be fake or local" })
  .default("fake");

const llmModelSchema = z
  .string({ error: "LLM_MODEL must be a non-empty string" })
  .default(GENERATION_DEFAULTS.llmModel)
  .transform((value) => value.trim())
  .refine((value) => value.length > 0, { message: "LLM_MODEL must be a non-empty string" });

const apiKeyDemoSchema = z
  .string({ error: "OPENROUTER_API_KEY_DEMO must be a string" })
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  });

const adminIngestTokenSchema = z
  .string({ error: ADMIN_INGEST_TOKEN_ERROR })
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  })
  .refine((value) => value === undefined || !WHITESPACE_PATTERN.test(value), {
    message: ADMIN_INGEST_TOKEN_WHITESPACE_ERROR,
  });

const chunkSizeSchema = integerEnvSchema({
  defaultValue: GENERATION_DEFAULTS.chunkSize,
  min: 1,
  max: MAX_SAFE_INTEGER,
  message: CHUNK_SIZE_ERROR,
});

const chunkOverlapSchema = integerEnvSchema({
  defaultValue: GENERATION_DEFAULTS.chunkOverlap,
  min: 0,
  max: MAX_SAFE_INTEGER,
  message: CHUNK_OVERLAP_ERROR,
});

const topKSchema = integerEnvSchema({
  defaultValue: GENERATION_DEFAULTS.topK,
  min: 1,
  max: MAX_SAFE_INTEGER,
  message: TOP_K_ERROR,
});

const llmTimeoutMsSchema = integerEnvSchema({
  defaultValue: GENERATION_DEFAULTS.llmTimeoutMs,
  min: 1,
  max: MAX_TIMER_MS,
  message: LLM_TIMEOUT_MS_ERROR,
});

const embeddingsTimeoutMsSchema = integerEnvSchema({
  defaultValue: GENERATION_DEFAULTS.embeddingsTimeoutMs,
  min: 1,
  max: MAX_TIMER_MS,
  message: EMBEDDINGS_TIMEOUT_MS_ERROR,
});

const maxTicketsSchema = integerEnvSchema({
  defaultValue: GENERATION_DEFAULTS.maxTickets,
  min: 1,
  max: 8,
  message: MAX_TICKETS_ERROR,
});

const maxOutputTokensSchema = integerEnvSchema({
  defaultValue: GENERATION_DEFAULTS.maxOutputTokens,
  min: 1,
  max: 3500,
  message: MAX_OUTPUT_TOKENS_ERROR,
});

const llmReasoningMaxTokensSchema = z
  .string({ error: LLM_REASONING_MAX_TOKENS_ERROR })
  .optional()
  .transform((value) => (value === undefined || value.trim().length === 0 ? undefined : value))
  .refine(
    (value) => {
      if (value === undefined) {
        return true;
      }
      if (!/^\d+$/.test(value)) {
        return false;
      }
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed > 0;
    },
    { message: LLM_REASONING_MAX_TOKENS_ERROR },
  )
  .transform((value) => (value === undefined ? undefined : Number(value)));

function parseWebOrigins(raw: string): readonly string[] | undefined {
  const candidates = raw.split(",").map((part) => part.trim());
  if (candidates.length === 0 || candidates.some((candidate) => candidate.length === 0)) {
    return undefined;
  }

  const origins: string[] = [];
  for (const candidate of candidates) {
    if (!/^https?:\/\/[^/?#\\\s]+\/?$/i.test(candidate) || candidate.includes("*")) {
      return undefined;
    }

    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      return undefined;
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return undefined;
    }
    if (url.username !== "" || url.password !== "" || url.hostname === "") {
      return undefined;
    }
    if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
      return undefined;
    }
    origins.push(url.origin);
  }

  return origins;
}

const webOriginSchema = z
  .string({ error: "WEB_ORIGIN is required" })
  .refine((value) => parseWebOrigins(value) !== undefined, { message: WEB_ORIGIN_ERROR })
  .transform((value) => parseWebOrigins(value) ?? []);

function postgresUrlSchema(fieldName: "DATABASE_URL" | "DIRECT_URL") {
  const errorMessage = `${fieldName} must be a valid postgres:// or postgresql:// URL`;
  return z.string({ error: `${fieldName} is required` }).refine(
    (value) => {
      try {
        const url = new URL(value);
        return (
          (url.protocol === "postgres:" || url.protocol === "postgresql:") && url.hostname !== ""
        );
      } catch {
        return false;
      }
    },
    { message: errorMessage },
  );
}

const envSchema = z
  .object({
    APP_ENV: appEnvSchema,
    PORT: portSchema,
    GENERATION_ENABLED: booleanFlagSchema,
    DEMO_KEY_ENABLED: booleanFlagSchema,
    BYOK_ENABLED: booleanFlagSchema,
    ADMIN_INGEST_ENABLED: booleanFlagSchema,
    LLM_PROVIDER: llmProviderSchema,
    EMBEDDINGS_PROVIDER: embeddingsProviderSchema,
    LLM_MODEL: llmModelSchema,
    LLM_TIMEOUT_MS: llmTimeoutMsSchema,
    MAX_OUTPUT_TOKENS: maxOutputTokensSchema,
    LLM_REASONING_MAX_TOKENS: llmReasoningMaxTokensSchema,
    EMBEDDINGS_TIMEOUT_MS: embeddingsTimeoutMsSchema,
    CHUNK_SIZE: chunkSizeSchema,
    CHUNK_OVERLAP: chunkOverlapSchema,
    TOP_K: topKSchema,
    MAX_TICKETS: maxTicketsSchema,
    ADMIN_INGEST_TOKEN: adminIngestTokenSchema,
    OPENROUTER_API_KEY_DEMO: apiKeyDemoSchema,
    WEB_ORIGIN: webOriginSchema,
    DATABASE_URL: postgresUrlSchema("DATABASE_URL"),
    DIRECT_URL: postgresUrlSchema("DIRECT_URL"),
  })
  .superRefine((env, ctx) => {
    if (env.APP_ENV === "production") {
      if (env.LLM_PROVIDER === "fake") {
        ctx.addIssue({
          code: "custom",
          path: ["LLM_PROVIDER"],
          message: "LLM_PROVIDER cannot be fake in production",
        });
      }
      if (env.EMBEDDINGS_PROVIDER === "fake") {
        ctx.addIssue({
          code: "custom",
          path: ["EMBEDDINGS_PROVIDER"],
          message: "EMBEDDINGS_PROVIDER cannot be fake in production",
        });
      }
      if (env.ADMIN_INGEST_ENABLED === true) {
        ctx.addIssue({
          code: "custom",
          path: ["ADMIN_INGEST_ENABLED"],
          message: "ADMIN_INGEST_ENABLED cannot be true in production",
        });
      }
    }

    if (env.APP_ENV === "test") {
      if (env.LLM_PROVIDER !== "fake") {
        ctx.addIssue({
          code: "custom",
          path: ["LLM_PROVIDER"],
          message: "LLM_PROVIDER must be fake in test",
        });
      }
      if (env.EMBEDDINGS_PROVIDER !== "fake") {
        ctx.addIssue({
          code: "custom",
          path: ["EMBEDDINGS_PROVIDER"],
          message: "EMBEDDINGS_PROVIDER must be fake in test",
        });
      }
    }

    if (
      typeof env.CHUNK_OVERLAP === "number" &&
      typeof env.CHUNK_SIZE === "number" &&
      env.CHUNK_OVERLAP >= env.CHUNK_SIZE
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["CHUNK_OVERLAP"],
        message: CHUNK_OVERLAP_RANGE_ERROR,
      });
    }

    if (
      env.GENERATION_ENABLED === true &&
      env.LLM_PROVIDER === "openrouter" &&
      !env.OPENROUTER_API_KEY_DEMO
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["OPENROUTER_API_KEY_DEMO"],
        message:
          "OPENROUTER_API_KEY_DEMO is required when GENERATION_ENABLED is true and LLM_PROVIDER is openrouter",
      });
    }

    if (env.ADMIN_INGEST_ENABLED === true && !env.ADMIN_INGEST_TOKEN) {
      ctx.addIssue({
        code: "custom",
        path: ["ADMIN_INGEST_TOKEN"],
        message: "ADMIN_INGEST_TOKEN is required when ADMIN_INGEST_ENABLED is true",
      });
    }
  });

export function parseConfig(source: EnvSource): AppConfig {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: issue.path.length > 0 ? issue.path.map(String).join(".") : "env",
      message: issue.message,
    }));
    throw new ConfigValidationError(issues);
  }

  const env = result.data;
  return {
    appEnv: env.APP_ENV,
    port: env.PORT,
    flags: {
      generationEnabled: env.GENERATION_ENABLED,
      demoKeyEnabled: env.DEMO_KEY_ENABLED,
      byokEnabled: env.BYOK_ENABLED,
      adminIngestEnabled: env.ADMIN_INGEST_ENABLED,
    },
    llm: {
      provider: env.LLM_PROVIDER,
      model: env.LLM_MODEL,
      apiKeyDemo: env.OPENROUTER_API_KEY_DEMO,
      timeoutMs: env.LLM_TIMEOUT_MS,
      maxOutputTokens: env.MAX_OUTPUT_TOKENS,
      ...(env.LLM_REASONING_MAX_TOKENS !== undefined
        ? { reasoningMaxTokens: env.LLM_REASONING_MAX_TOKENS }
        : {}),
    },
    embeddings: {
      provider: env.EMBEDDINGS_PROVIDER,
      timeoutMs: env.EMBEDDINGS_TIMEOUT_MS,
    },
    ingestion: {
      chunkSize: env.CHUNK_SIZE,
      chunkOverlap: env.CHUNK_OVERLAP,
    },
    retrieval: {
      topK: env.TOP_K,
    },
    generation: {
      maxTickets: env.MAX_TICKETS,
    },
    admin: {
      token: env.ADMIN_INGEST_TOKEN,
    },
    webOrigins: env.WEB_ORIGIN,
    database: {
      url: env.DATABASE_URL,
      directUrl: env.DIRECT_URL,
    },
  };
}
