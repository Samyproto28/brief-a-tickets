import {
  GENERATION_DEFAULTS,
  type EmbeddingsProvider,
  type EvaluationRepositoryHandle,
  type LlmProvider,
  type OpenRouterLlmProviderOptions,
} from "@brief-a-tickets/api/eval";
import type { RealEvalArgs } from "../cli/args.js";
import type { RealEvalEnv } from "../config/real-env.js";
import { RealRuntimeError } from "./real-errors.js";

export function createRepositoryHandle(
  factory: ((databaseUrl: string) => EvaluationRepositoryHandle) | undefined,
  databaseUrl: string,
): EvaluationRepositoryHandle {
  if (typeof factory !== "function") {
    throw new RealRuntimeError("runtime_dependency_missing");
  }
  try {
    const handle = factory(databaseUrl);
    if (
      handle === null ||
      typeof handle !== "object" ||
      handle.repository === undefined ||
      typeof handle.close !== "function"
    ) {
      throw new RealRuntimeError("repository_initialization_failed");
    }
    return handle;
  } catch (error) {
    if (error instanceof RealRuntimeError) {
      throw error;
    }
    throw new RealRuntimeError("repository_initialization_failed");
  }
}

export function createEmbeddingsProvider(
  factory: (() => EmbeddingsProvider) | undefined,
): EmbeddingsProvider {
  if (typeof factory !== "function") {
    throw new RealRuntimeError("runtime_dependency_missing");
  }
  try {
    return factory();
  } catch {
    throw new RealRuntimeError("embeddings_initialization_failed");
  }
}

export function createLlmProvider(
  factory: ((options: OpenRouterLlmProviderOptions) => LlmProvider) | undefined,
  env: RealEvalEnv,
  args: RealEvalArgs,
): LlmProvider {
  if (typeof factory !== "function") {
    throw new RealRuntimeError("runtime_dependency_missing");
  }
  try {
    return factory({
      apiKey: env.apiKey,
      model: args.model,
      timeoutMs: GENERATION_DEFAULTS.llmTimeoutMs,
      maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
      ...(env.reasoningMaxTokens !== undefined
        ? { reasoningMaxTokens: env.reasoningMaxTokens }
        : {}),
    });
  } catch {
    throw new RealRuntimeError("llm_initialization_failed");
  }
}
