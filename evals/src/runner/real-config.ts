import {
  EMBEDDING_DIMENSION,
  GENERATION_DEFAULTS,
  LOCAL_EMBEDDING_MODEL,
  PROMPT_VERSION,
  type EmbeddingsProvider,
  type EvaluationRepositoryHandle,
  type LlmProvider,
  type OpenRouterLlmProviderOptions,
} from "@brief-a-tickets/api/eval";
import type { RealEvalArgs } from "../cli/args.js";
import type { RealEvalEnv } from "../config/real-env.js";
import { deriveChunkOverlap } from "../datasets/source-verification.js";
import type { EvalReport, EvalRunConfig, WrittenReportPaths } from "../report/index.js";
import type { Clock } from "./clock.js";
import type { ReportArtifactReader } from "./real-report-safety.js";

export interface RealEvalResult {
  readonly exitCode: 0 | 1;
  readonly status: "passed" | "failed" | "partial";
  readonly report: EvalReport;
  readonly reportPaths?: WrittenReportPaths;
}

export interface RealPreflightDeps {
  readonly args: RealEvalArgs;
  readonly env: RealEvalEnv;
  readonly repoRoot: string;
  readonly holdoutManifestPath?: string;
  readonly skipLocalModel?: boolean;
  readonly localModelVerifier?: () => Promise<void>;
}

export interface RealPreflightResult {
  readonly set: RealEvalArgs["set"];
  readonly taskCount: number;
  readonly labelledCount: number;
  readonly injectionCount: number;
}

export interface RealEvalDeps {
  readonly args: RealEvalArgs;
  readonly env: RealEvalEnv;
  readonly clock: Clock;
  readonly repositoryHandleFactory?: (databaseUrl: string) => EvaluationRepositoryHandle;
  readonly embeddingsFactory?: () => EmbeddingsProvider;
  readonly llmProviderFactory?: (options: OpenRouterLlmProviderOptions) => LlmProvider;
  readonly localModelVerifier?: () => Promise<void>;
  readonly repoRoot: string;
  readonly holdoutManifestPath?: string;
  readonly corpusSourceDir?: string;
  readonly reportsDir?: string;
  readonly readReportFile?: ReportArtifactReader;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

export interface RunConfigContext {
  readonly args: RealEvalArgs;
  readonly env: RealEvalEnv;
  readonly canonicalBudgetUsd: string;
}

export function createRunConfig(context: RunConfigContext): EvalRunConfig {
  return {
    mode: "real",
    set: context.args.set,
    model: context.args.model,
    promptVersion: PROMPT_VERSION,
    chunkSize: context.args.chunkSize,
    chunkOverlap: deriveChunkOverlap(context.args.chunkSize),
    topK: context.args.topK,
    embedding: {
      provider: "local",
      model: LOCAL_EMBEDDING_MODEL,
      dimension: EMBEDDING_DIMENSION,
      costUsdPerMtok: "0",
    },
    prices: {
      inputUsdPerMtok: context.env.pricing.inputUsdPerMtok,
      outputUsdPerMtok: context.env.pricing.outputUsdPerMtok,
    },
    maxBudgetUsd: context.canonicalBudgetUsd,
    maxTickets: GENERATION_DEFAULTS.maxTickets,
    maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
    ...(context.env.reasoningMaxTokens !== undefined
      ? { reasoningMaxTokens: context.env.reasoningMaxTokens }
      : {}),
    concurrency: 1,
  };
}
