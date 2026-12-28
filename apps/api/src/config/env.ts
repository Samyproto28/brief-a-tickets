import { z } from "zod";

export type EnvSource = Record<string, string | undefined>;
export type AppEnv = "local" | "test" | "staging" | "production";
export type LlmProvider = "fake" | "openrouter";
export type EmbeddingsProvider = "fake" | "local";

export interface FeatureFlags {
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
  };
  readonly embeddings: {
    readonly provider: EmbeddingsProvider;
  };
  readonly webOrigins: readonly string[];
  readonly database: {
    readonly url: string;
    readonly directUrl: string;
  };
}

export interface ConfigIssue {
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

const DEFAULT_PORT = 3001;
const DEFAULT_LLM_MODEL = "google/gemma-4-26b-a4b-it:free";
const PORT_ERROR = "PORT must be an integer between 1 and 65535";
const BOOLEAN_ERROR = "Boolean flags must be 'true' or 'false'";
const WEB_ORIGIN_ERROR =
  "WEB_ORIGIN must contain one or more exact http(s) origins without wildcards, paths, queries, or fragments";

const appEnvSchema = z
  .enum(["local", "test", "staging", "production"], {
    error: "APP_ENV must be local, test, staging, or production",
  })
  .default("local");

const portSchema = z
  .string({ error: PORT_ERROR })
  .default(String(DEFAULT_PORT))
  .refine((value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535, {
    message: PORT_ERROR,
  })
  .transform((value) => Number(value));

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
  .default(DEFAULT_LLM_MODEL)
  .transform((value) => value.trim())
  .refine((value) => value.length > 0, { message: "LLM_MODEL must be a non-empty string" });

const apiKeyDemoSchema = z
  .string({ error: "OPENROUTER_API_KEY_DEMO must be a string" })
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  });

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
    },
    embeddings: {
      provider: env.EMBEDDINGS_PROVIDER,
    },
    webOrigins: env.WEB_ORIGIN,
    database: {
      url: env.DATABASE_URL,
      directUrl: env.DIRECT_URL,
    },
  };
}
