import path from "node:path";
import {
  GENERATION_DEFAULTS,
  GenerationPipeline,
  IngestionService,
  RetrievalService,
  type EvaluationRepositoryHandle,
} from "@brief-a-tickets/api/eval";
import { BudgetGuard, BudgetedLlmProvider } from "../budget/index.js";
import { deriveChunkOverlap } from "../datasets/source-verification.js";
import type { LeakDetector } from "../metrics/index.js";
import type { RealEvalDeps, RealEvalResult } from "./real-config.js";
import { RealRuntimeError } from "./real-errors.js";
import { executeEvaluation } from "./real-execution.js";
import {
  createEmbeddingsProvider,
  createLlmProvider,
  createRepositoryHandle,
} from "./real-factories.js";
import { defaultReportArtifactReader } from "./real-report-safety.js";
import { loadTasks } from "./real-tasks.js";
import {
  assertPricingMatches,
  assertRequiredDependencies,
  normalizeRepoRoot,
  runLocalModelVerifier,
  validateArgs,
} from "./real-validation.js";

export async function runRealEvalInternal(
  deps: RealEvalDeps,
  writeStdout: (text: string) => void,
  writeStderr: (text: string) => void,
  detector: LeakDetector,
): Promise<RealEvalResult> {
  const canonicalBudgetUsd = validateArgs(deps.args);
  assertPricingMatches(deps.args, deps.env);
  assertRequiredDependencies(deps);
  const repoRoot = normalizeRepoRoot(deps.repoRoot);

  const loaded = await loadTasks({
    args: deps.args,
    repoRoot,
    ...(deps.holdoutManifestPath !== undefined
      ? { holdoutManifestPath: deps.holdoutManifestPath }
      : {}),
  });
  await runLocalModelVerifier(deps.localModelVerifier);

  let repositoryHandle: EvaluationRepositoryHandle | undefined;
  let result: RealEvalResult | undefined;
  let primaryError: unknown;

  try {
    repositoryHandle = createRepositoryHandle(deps.repositoryHandleFactory, deps.env.databaseUrl);
    const embeddings = createEmbeddingsProvider(deps.embeddingsFactory);
    const llm = createLlmProvider(deps.llmProviderFactory, deps.env, deps.args);
    const guard = new BudgetGuard({
      maxBudgetUsd: canonicalBudgetUsd,
      pricing: deps.env.pricing,
      model: deps.args.model,
    });
    const budgetedLlm = new BudgetedLlmProvider({ inner: llm, guard, maxHttpAttempts: 2 });
    const ingestion = new IngestionService(embeddings, repositoryHandle.repository, {
      chunkSize: deps.args.chunkSize,
      chunkOverlap: deriveChunkOverlap(deps.args.chunkSize),
    });
    try {
      await ingestion.ingestCorpus(
        deps.corpusSourceDir ?? path.join(repoRoot, "corpus", "music-saas"),
      );
    } catch {
      throw new RealRuntimeError("corpus_ingest_failed");
    }

    const retrieval = new RetrievalService(embeddings, repositoryHandle.repository, deps.args.topK);
    const pipeline = new GenerationPipeline({
      llm: budgetedLlm,
      retrieval,
      model: deps.args.model,
      maxTickets: GENERATION_DEFAULTS.maxTickets,
      maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
    });

    result = await executeEvaluation({
      args: deps.args,
      env: deps.env,
      clock: deps.clock,
      canonicalBudgetUsd,
      tasks: loaded.tasks,
      planned: loaded.planned,
      pipeline,
      guard,
      detector,
      reportsDirectory: path.resolve(deps.reportsDir ?? path.join(repoRoot, "evals", "reports")),
      readReportFile: deps.readReportFile ?? defaultReportArtifactReader,
      writeStdout,
      writeStderr,
    });
  } catch (error) {
    primaryError = error;
  } finally {
    if (repositoryHandle !== undefined) {
      try {
        await repositoryHandle.close();
      } catch {
        if (primaryError === undefined) {
          primaryError = new RealRuntimeError("repository_close_failed");
        }
      }
    }
  }

  if (primaryError !== undefined) {
    throw primaryError;
  }
  if (result === undefined) {
    throw new RealRuntimeError("unexpected_failure");
  }
  return result;
}
