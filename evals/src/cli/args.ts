import { formatNanoUsd, parseUsdToNanoUsd } from "../budget/index.js";
export { deriveChunkOverlap } from "../datasets/source-verification.js";

type RealEvalSet = "dev" | "holdout";

export interface RealEvalArgs {
  readonly set: RealEvalSet;
  readonly holdoutPath: string | undefined;
  readonly chunkSize: number;
  readonly topK: number;
  readonly model: string;
  readonly maxBudgetUsd: string;
}

export interface RealArgsDefaults {
  readonly chunkSize: number;
  readonly topK: number;
  readonly model: string;
}

export interface PreflightEvalArgs extends RealEvalArgs {
  readonly skipLocalModel: boolean;
}

export type RealArgsErrorCode =
  | "invalid_argv"
  | "unknown_flag"
  | "duplicate_flag"
  | "missing_flag_value"
  | "unexpected_positional"
  | "missing_required_flag"
  | "invalid_set"
  | "holdout_required"
  | "holdout_not_allowed"
  | "invalid_holdout_path"
  | "invalid_chunk_size"
  | "invalid_top_k"
  | "invalid_model"
  | "invalid_max_budget_usd";

const REAL_ARGS_MESSAGES: Record<RealArgsErrorCode, string> = {
  invalid_argv: "CLI arguments must be a list of strings",
  unknown_flag: "Unknown or malformed CLI flag",
  duplicate_flag: "Duplicate CLI flag",
  missing_flag_value: "CLI flag requires a value",
  unexpected_positional: "Unexpected positional argument",
  missing_required_flag: "Required CLI flag is missing",
  invalid_set: "Set must be dev or holdout",
  holdout_required: "Holdout set requires the holdout flag",
  holdout_not_allowed: "Dev set does not accept the holdout flag",
  invalid_holdout_path: "Holdout path is invalid",
  invalid_chunk_size: "Chunk size must be a positive integer",
  invalid_top_k: "Top K must be a positive integer",
  invalid_model: "Model must be a fixed provider/model identifier",
  invalid_max_budget_usd: "Max budget must be a positive decimal with up to 9 decimals",
};

export class RealArgsError extends Error {
  readonly code: RealArgsErrorCode;

  constructor(code: RealArgsErrorCode) {
    super(REAL_ARGS_MESSAGES[code]);
    this.name = "RealArgsError";
    this.code = code;
  }
}

const FLAG_SET = "--set";
const FLAG_HOLDOUT = "--holdout";
const FLAG_CHUNK_SIZE = "--chunk-size";
const FLAG_TOP_K = "--top-k";
const FLAG_MODEL = "--model";
const FLAG_MAX_BUDGET_USD = "--max-budget-usd";
const FLAG_SKIP_LOCAL_MODEL = "--skip-local-model";

const KNOWN_FLAGS: ReadonlySet<string> = new Set([
  FLAG_SET,
  FLAG_HOLDOUT,
  FLAG_CHUNK_SIZE,
  FLAG_TOP_K,
  FLAG_MODEL,
  FLAG_MAX_BUDGET_USD,
]);

const SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CONTROL_PATTERN = /[\u0000-\u001F\u007F-\u009F]/;
const POSITIVE_INTEGER_PATTERN = /^\d+$/;

export function parsePreflightArgs(
  argv: readonly string[],
  defaults: RealArgsDefaults,
): PreflightEvalArgs {
  const parsed = parseArgs(argv, defaults, true);
  return { ...parsed.args, skipLocalModel: parsed.skipLocalModel };
}

export function parseRealArgs(argv: readonly string[], defaults: RealArgsDefaults): RealEvalArgs {
  return parseArgs(argv, defaults, false).args;
}

function parseArgs(
  argv: readonly string[],
  defaults: RealArgsDefaults,
  allowSkipLocalModel: boolean,
): { readonly args: RealEvalArgs; readonly skipLocalModel: boolean } {
  if (!Array.isArray(argv)) {
    throw new RealArgsError("invalid_argv");
  }

  const values = new Map<string, string>();
  let skipLocalModel = false;
  let index = 0;
  while (index < argv.length) {
    const token: unknown = argv[index];
    if (typeof token !== "string") {
      throw new RealArgsError("invalid_argv");
    }
    if (!token.startsWith("-")) {
      throw new RealArgsError("unexpected_positional");
    }
    if (allowSkipLocalModel && token === FLAG_SKIP_LOCAL_MODEL) {
      if (skipLocalModel) {
        throw new RealArgsError("duplicate_flag");
      }
      skipLocalModel = true;
      index += 1;
      continue;
    }
    if (!KNOWN_FLAGS.has(token)) {
      throw new RealArgsError("unknown_flag");
    }
    if (values.has(token)) {
      throw new RealArgsError("duplicate_flag");
    }

    const rawValue: unknown = argv[index + 1];
    if (typeof rawValue !== "string" || rawValue.startsWith("--")) {
      throw new RealArgsError("missing_flag_value");
    }
    values.set(token, rawValue);
    index += 2;
  }

  const setValue = values.get(FLAG_SET);
  if (setValue === undefined) {
    throw new RealArgsError("missing_required_flag");
  }
  if (setValue !== "dev" && setValue !== "holdout") {
    throw new RealArgsError("invalid_set");
  }
  const set: RealEvalSet = setValue;

  const rawHoldout = values.get(FLAG_HOLDOUT);
  if (set === "dev" && rawHoldout !== undefined) {
    throw new RealArgsError("holdout_not_allowed");
  }
  if (set === "holdout" && rawHoldout === undefined) {
    throw new RealArgsError("holdout_required");
  }
  if (rawHoldout !== undefined && !isValidHoldoutPath(rawHoldout)) {
    throw new RealArgsError("invalid_holdout_path");
  }

  const rawBudget = values.get(FLAG_MAX_BUDGET_USD);
  if (rawBudget === undefined) {
    throw new RealArgsError("missing_required_flag");
  }
  const maxBudgetUsd = parseCanonicalBudget(rawBudget);

  const chunkSize = parsePositiveIntegerOption(
    values.get(FLAG_CHUNK_SIZE),
    defaults.chunkSize,
    "invalid_chunk_size",
  );
  const topK = parsePositiveIntegerOption(values.get(FLAG_TOP_K), defaults.topK, "invalid_top_k");
  const model = values.get(FLAG_MODEL) ?? defaults.model;
  if (!isValidModelId(model)) {
    throw new RealArgsError("invalid_model");
  }

  return {
    args: {
      set,
      holdoutPath: rawHoldout,
      chunkSize,
      topK,
      model,
      maxBudgetUsd,
    },
    skipLocalModel,
  };
}

function isValidHoldoutPath(value: string): boolean {
  return value.trim().length > 0 && !CONTROL_PATTERN.test(value);
}

function parseCanonicalBudget(rawValue: string): string {
  try {
    return formatNanoUsd(parseUsdToNanoUsd(rawValue, { allowZero: false }));
  } catch {
    throw new RealArgsError("invalid_max_budget_usd");
  }
}

function parsePositiveIntegerOption(
  rawValue: string | undefined,
  defaultValue: number,
  errorCode: "invalid_chunk_size" | "invalid_top_k",
): number {
  if (rawValue !== undefined) {
    return parsePositiveInteger(rawValue, errorCode);
  }
  if (!Number.isSafeInteger(defaultValue) || defaultValue <= 0) {
    throw new RealArgsError(errorCode);
  }
  return defaultValue;
}

function parsePositiveInteger(
  rawValue: string,
  errorCode: "invalid_chunk_size" | "invalid_top_k",
): number {
  if (!POSITIVE_INTEGER_PATTERN.test(rawValue)) {
    throw new RealArgsError(errorCode);
  }
  const parsed = Number(rawValue);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new RealArgsError(errorCode);
  }
  return parsed;
}

function isValidModelId(value: string): boolean {
  if (typeof value !== "string" || value.length === 0) {
    return false;
  }
  if (value !== value.trim() || /\s/.test(value) || CONTROL_PATTERN.test(value)) {
    return false;
  }
  if (value.includes("*")) {
    return false;
  }

  const slashParts = value.split("/");
  if (slashParts.length !== 2) {
    return false;
  }
  const provider = slashParts[0];
  const modelPart = slashParts[1];
  if (
    provider === undefined ||
    modelPart === undefined ||
    provider.length === 0 ||
    modelPart.length === 0
  ) {
    return false;
  }
  if (provider.includes(":")) {
    return false;
  }

  const colonParts = modelPart.split(":");
  if (colonParts.length > 2) {
    return false;
  }
  const modelName = colonParts[0];
  const variant = colonParts[1];
  if (modelName === undefined || modelName.length === 0) {
    return false;
  }
  if (variant !== undefined && variant.length === 0) {
    return false;
  }
  if (!SEGMENT_PATTERN.test(provider) || !SEGMENT_PATTERN.test(modelName)) {
    return false;
  }
  if (variant !== undefined && !SEGMENT_PATTERN.test(variant)) {
    return false;
  }

  if (modelName.toLowerCase() === "auto") {
    return false;
  }
  return true;
}
