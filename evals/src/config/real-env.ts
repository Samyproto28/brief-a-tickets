import {
  PricingError,
  resolvePricing,
  type PricingErrorCode,
  type ResolvedPricing,
} from "../budget/index.js";

export type RealEnvSource = Record<string, string | undefined>;

export interface ReadRealEvalEnvInput {
  readonly model: string;
  readonly env: RealEnvSource;
}

export interface RealEvalEnv {
  readonly databaseUrl: string;
  readonly apiKey: string;
  readonly pricing: ResolvedPricing;
  readonly reasoningMaxTokens?: number;
}

export type RealEnvErrorCode =
  | "invalid_env"
  | "database_url_missing"
  | "database_url_invalid"
  | "api_key_missing"
  | "reasoning_max_tokens_invalid"
  | "pricing_missing"
  | "pricing_invalid";

const REAL_ENV_MESSAGES: Record<RealEnvErrorCode, string> = {
  invalid_env: "Real eval environment is invalid",
  database_url_missing: "EVAL_DATABASE_URL is required",
  database_url_invalid: "EVAL_DATABASE_URL must be a valid postgres:// or postgresql:// URL",
  api_key_missing: "OPENROUTER_API_KEY_EVALS is required",
  reasoning_max_tokens_invalid: "EVAL_LLM_REASONING_MAX_TOKENS must be a positive safe integer",
  pricing_missing: "Evaluation LLM prices are missing for a non-free model",
  pricing_invalid: "Evaluation LLM prices are invalid",
};

export class RealEnvError extends Error {
  readonly code: RealEnvErrorCode;

  constructor(code: RealEnvErrorCode) {
    super(REAL_ENV_MESSAGES[code]);
    this.name = "RealEnvError";
    this.code = code;
  }
}

const DATABASE_URL_KEY = "EVAL_DATABASE_URL";
const API_KEY_ENV_KEY = "OPENROUTER_API_KEY_EVALS";
const REASONING_MAX_TOKENS_ENV_KEY = "EVAL_LLM_REASONING_MAX_TOKENS";
const CONTROL_OR_WHITESPACE_PATTERN = /[\s\u0000-\u001F\u007F]/;

export function readRealEvalEnv(input: ReadRealEvalEnvInput): RealEvalEnv {
  const env = input.env;
  if (typeof env !== "object" || env === null || Array.isArray(env)) {
    throw new RealEnvError("invalid_env");
  }

  const databaseUrl = readDatabaseUrl(env);
  const apiKey = readApiKey(env);
  const pricing = readPricing(input.model, env);
  const reasoningMaxTokens = readReasoningMaxTokens(env);

  return {
    databaseUrl,
    apiKey,
    pricing,
    ...(reasoningMaxTokens !== undefined ? { reasoningMaxTokens } : {}),
  };
}

function readDatabaseUrl(env: RealEnvSource): string {
  const rawValue = env[DATABASE_URL_KEY];
  if (rawValue === undefined || rawValue.trim().length === 0) {
    throw new RealEnvError("database_url_missing");
  }
  if (rawValue !== rawValue.trim() || CONTROL_OR_WHITESPACE_PATTERN.test(rawValue)) {
    throw new RealEnvError("database_url_invalid");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawValue);
  } catch {
    throw new RealEnvError("database_url_invalid");
  }
  if (
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") ||
    parsed.hostname.length === 0
  ) {
    throw new RealEnvError("database_url_invalid");
  }
  return rawValue;
}

function readApiKey(env: RealEnvSource): string {
  const rawValue = env[API_KEY_ENV_KEY];
  const trimmed = rawValue?.trim();
  if (trimmed === undefined || trimmed.length === 0) {
    throw new RealEnvError("api_key_missing");
  }
  return trimmed;
}

function readReasoningMaxTokens(env: RealEnvSource): number | undefined {
  const rawValue = env[REASONING_MAX_TOKENS_ENV_KEY];
  if (rawValue === undefined || rawValue === "") {
    return undefined;
  }
  if (!/^\d+$/.test(rawValue)) {
    throw new RealEnvError("reasoning_max_tokens_invalid");
  }
  const parsed = Number(rawValue);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new RealEnvError("reasoning_max_tokens_invalid");
  }
  return parsed;
}

function readPricing(model: string, env: RealEnvSource): ResolvedPricing {
  try {
    return resolvePricing({ model, env });
  } catch (error) {
    if (error instanceof PricingError) {
      throw new RealEnvError(mapPricingErrorCode(error.code));
    }
    throw new RealEnvError("pricing_invalid");
  }
}

function mapPricingErrorCode(code: PricingErrorCode): RealEnvErrorCode {
  return code === "price_missing" ? "pricing_missing" : "pricing_invalid";
}
