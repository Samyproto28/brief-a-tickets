import path from "node:path";
import type { RealEvalArgs } from "../cli/args.js";
import type { RealEvalEnv } from "../config/real-env.js";
import { formatNanoUsd, parseUsdToNanoUsd } from "../budget/index.js";
import type { Clock } from "./clock.js";
import { RealRuntimeError } from "./real-errors.js";

const CONTROL_PATTERN = /[\u0000-\u001F\u007F-\u009F]/;

export function validateArgs(args: RealEvalArgs): string {
  if (args.set !== "dev" && args.set !== "holdout") {
    throw new RealRuntimeError("invalid_arguments");
  }
  if (args.set === "holdout") {
    if (
      typeof args.holdoutPath !== "string" ||
      args.holdoutPath.trim().length === 0 ||
      CONTROL_PATTERN.test(args.holdoutPath)
    ) {
      throw new RealRuntimeError("invalid_arguments");
    }
  } else if (args.holdoutPath !== undefined) {
    throw new RealRuntimeError("invalid_arguments");
  }
  if (!Number.isSafeInteger(args.chunkSize) || args.chunkSize <= 0) {
    throw new RealRuntimeError("invalid_arguments");
  }
  if (!Number.isSafeInteger(args.topK) || args.topK <= 0) {
    throw new RealRuntimeError("invalid_arguments");
  }
  if (typeof args.model !== "string" || args.model.trim().length === 0) {
    throw new RealRuntimeError("invalid_arguments");
  }
  if (typeof args.maxBudgetUsd !== "string") {
    throw new RealRuntimeError("invalid_arguments");
  }
  try {
    return formatNanoUsd(parseUsdToNanoUsd(args.maxBudgetUsd, { allowZero: false }));
  } catch {
    throw new RealRuntimeError("invalid_arguments");
  }
}

export function normalizeRepoRoot(repoRoot: string): string {
  if (
    typeof repoRoot !== "string" ||
    repoRoot.trim().length === 0 ||
    CONTROL_PATTERN.test(repoRoot) ||
    repoRoot.includes("\0")
  ) {
    throw new RealRuntimeError("invalid_arguments");
  }
  return path.resolve(repoRoot);
}

export function assertPricingMatches(args: RealEvalArgs, env: RealEvalEnv): void {
  if (
    typeof env !== "object" ||
    env === null ||
    typeof env.pricing !== "object" ||
    env.pricing === null ||
    env.pricing.model !== args.model
  ) {
    throw new RealRuntimeError("pricing_model_mismatch");
  }
}

export function assertRequiredDependencies(deps: {
  readonly repositoryHandleFactory?: unknown;
  readonly embeddingsFactory?: unknown;
  readonly llmProviderFactory?: unknown;
  readonly localModelVerifier?: unknown;
  readonly clock?: unknown;
}): void {
  if (
    typeof deps.repositoryHandleFactory !== "function" ||
    typeof deps.embeddingsFactory !== "function" ||
    typeof deps.llmProviderFactory !== "function" ||
    typeof deps.localModelVerifier !== "function"
  ) {
    throw new RealRuntimeError("runtime_dependency_missing");
  }
  const clock = deps.clock;
  if (
    typeof clock !== "object" ||
    clock === null ||
    typeof (clock as Clock).now !== "function" ||
    typeof (clock as Clock).monotonicMs !== "function"
  ) {
    throw new RealRuntimeError("runtime_dependency_missing");
  }
}

export async function runLocalModelVerifier(
  verifier: (() => Promise<void>) | undefined,
): Promise<void> {
  if (typeof verifier !== "function") {
    throw new RealRuntimeError("runtime_dependency_missing");
  }
  try {
    await verifier();
  } catch {
    throw new RealRuntimeError("local_model_preflight_failed");
  }
}

export function readClockTimestamp(clock: Clock): string {
  let date: Date;
  try {
    date = clock.now();
  } catch {
    throw new RealRuntimeError("clock_invalid");
  }
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new RealRuntimeError("clock_invalid");
  }
  return date.toISOString();
}
