import { unlink } from "node:fs/promises";
import path from "node:path";
import {
  EMBEDDING_DIMENSION,
  GENERATION_DEFAULTS,
  GenerationPipeline,
  IngestionService,
  LOCAL_EMBEDDING_MODEL,
  PROMPT_VERSION,
  RetrievalService,
  type EmbeddingsProvider,
  type EvaluationRepositoryHandle,
  type LlmProvider,
  type OpenRouterLlmProviderOptions,
} from "@brief-a-tickets/api/eval";
import {
  BudgetGuard,
  BudgetedLlmProvider,
  formatNanoUsd,
  parseUsdToNanoUsd,
} from "../budget/index.js";
import type { RealEvalArgs } from "../cli/args.js";
import type { RealEvalEnv } from "../config/real-env.js";
import {
  loadLabelledBriefs,
  loadPromptInjectionBriefs,
  verifyHoldoutFiles,
  type ExpectedDecision,
} from "../datasets/index.js";
import { deriveChunkOverlap } from "../datasets/source-verification.js";
import {
  createLeakDetector,
  evaluateInjectionCase,
  evaluateMetrics,
  scanGeneratedResponse,
  type InjectionCaseResult,
  type LeakDetector,
  type PlannedGeneration,
} from "../metrics/index.js";
import {
  buildEvalReport,
  holdoutAlias,
  injectionAlias,
  renderMarkdown,
  renderReportJson,
  writeReport,
  type EvalReport,
  type EvalRunConfig,
  type FailureReasonCode,
  type WrittenReportPaths,
} from "../report/index.js";
import type { Clock } from "./clock.js";
import { evaluateBrief, type BriefRunResult } from "./evaluate-brief.js";

export type RealRuntimeErrorCode =
  | "invalid_arguments"
  | "pricing_model_mismatch"
  | "runtime_dependency_missing"
  | "holdout_invalid"
  | "dataset_invalid"
  | "local_model_preflight_failed"
  | "repository_initialization_failed"
  | "embeddings_initialization_failed"
  | "llm_initialization_failed"
  | "corpus_ingest_failed"
  | "repository_close_failed"
  | "report_write_failed"
  | "report_leak_detected"
  | "clock_invalid"
  | "unexpected_failure";

const REAL_RUNTIME_MESSAGES: Record<RealRuntimeErrorCode, string> = {
  invalid_arguments: "Real eval arguments are invalid",
  pricing_model_mismatch: "Resolved pricing model does not match the evaluated model",
  runtime_dependency_missing: "Required real eval runtime dependency is missing",
  holdout_invalid: "Holdout preflight failed",
  dataset_invalid: "Evaluation dataset preflight failed",
  local_model_preflight_failed: "Local embedding model preflight failed",
  repository_initialization_failed: "Evaluation repository could not be initialized",
  embeddings_initialization_failed: "Embedding provider could not be initialized",
  llm_initialization_failed: "LLM provider could not be initialized",
  corpus_ingest_failed: "Corpus ingestion failed",
  repository_close_failed: "Evaluation repository could not be closed",
  report_write_failed: "Evaluation report could not be written",
  report_leak_detected: "Evaluation report failed leak detection",
  clock_invalid: "Evaluation clock returned an invalid date",
  unexpected_failure: "Real eval failed unexpectedly",
};

export class RealRuntimeError extends Error {
  readonly code: RealRuntimeErrorCode;

  constructor(code: RealRuntimeErrorCode) {
    super(REAL_RUNTIME_MESSAGES[code]);
    this.name = "RealRuntimeError";
    this.code = code;
  }
}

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
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

interface EvalTask {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly briefText: string;
  readonly decisions: readonly ExpectedDecision[];
}

interface LoadedTasks {
  readonly tasks: readonly EvalTask[];
  readonly planned: readonly PlannedGeneration[];
}

interface ExecutionContext {
  readonly args: RealEvalArgs;
  readonly env: RealEvalEnv;
  readonly clock: Clock;
  readonly canonicalBudgetUsd: string;
  readonly tasks: readonly EvalTask[];
  readonly planned: readonly PlannedGeneration[];
  readonly pipeline: GenerationPipeline;
  readonly guard: BudgetGuard;
  readonly detector: LeakDetector;
  readonly reportsDirectory: string;
  readonly writeStdout: (text: string) => void;
  readonly writeStderr: (text: string) => void;
}

const CONTROL_PATTERN = /[\u0000-\u001F\u007F-\u009F]/;

export async function preflightRealEval(deps: RealPreflightDeps): Promise<RealPreflightResult> {
  validateArgs(deps.args);
  assertPricingMatches(deps.args, deps.env);
  const repoRoot = normalizeRepoRoot(deps.repoRoot);
  const loaded = await loadTasks({
    args: deps.args,
    repoRoot,
    ...(deps.holdoutManifestPath !== undefined
      ? { holdoutManifestPath: deps.holdoutManifestPath }
      : {}),
  });
  return {
    set: deps.args.set,
    taskCount: loaded.tasks.length,
    labelledCount: loaded.tasks.filter((task) => task.kind === "labelled").length,
    injectionCount: loaded.tasks.filter((task) => task.kind === "injection").length,
  };
}

export async function runRealEval(deps: RealEvalDeps): Promise<RealEvalResult> {
  const writeStdout = deps.stdout ?? ((text: string) => process.stdout.write(text));
  const writeStderr = deps.stderr ?? ((text: string) => process.stderr.write(text));

  try {
    return await runRealEvalInternal(deps, writeStdout, writeStderr);
  } catch (error) {
    const runtimeError =
      error instanceof RealRuntimeError ? error : new RealRuntimeError("unexpected_failure");
    writeStderr(formatErrorLine(runtimeError));
    if (runtimeError === error) {
      throw error;
    }
    throw runtimeError;
  }
}

async function runRealEvalInternal(
  deps: RealEvalDeps,
  writeStdout: (text: string) => void,
  writeStderr: (text: string) => void,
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

    const detector = createLeakDetector([deps.env.apiKey, deps.env.databaseUrl]);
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

function validateArgs(args: RealEvalArgs): string {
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

function normalizeRepoRoot(repoRoot: string): string {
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

function assertPricingMatches(args: RealEvalArgs, env: RealEvalEnv): void {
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

function assertRequiredDependencies(deps: RealEvalDeps): void {
  if (
    typeof deps.repositoryHandleFactory !== "function" ||
    typeof deps.embeddingsFactory !== "function" ||
    typeof deps.llmProviderFactory !== "function" ||
    typeof deps.localModelVerifier !== "function"
  ) {
    throw new RealRuntimeError("runtime_dependency_missing");
  }
  if (
    typeof deps.clock !== "object" ||
    deps.clock === null ||
    typeof deps.clock.now !== "function" ||
    typeof deps.clock.monotonicMs !== "function"
  ) {
    throw new RealRuntimeError("runtime_dependency_missing");
  }
}

async function loadTasks(options: {
  readonly args: RealEvalArgs;
  readonly repoRoot: string;
  readonly holdoutManifestPath?: string;
}): Promise<LoadedTasks> {
  const { args, repoRoot } = options;
  const labelledTasks: EvalTask[] = [];
  if (args.set === "holdout") {
    const holdoutPath = args.holdoutPath;
    if (holdoutPath === undefined) {
      throw new RealRuntimeError("invalid_arguments");
    }
    let holdoutBriefs;
    try {
      holdoutBriefs = await verifyHoldoutFiles({
        holdoutPath,
        manifestPath:
          options.holdoutManifestPath ?? path.join(repoRoot, "evals", "holdout.manifest.json"),
      });
    } catch {
      throw new RealRuntimeError("holdout_invalid");
    }
    for (const [index, brief] of holdoutBriefs.entries()) {
      labelledTasks.push({
        alias: holdoutAlias(index + 1),
        kind: "labelled",
        briefText: brief.brief,
        decisions: brief.decisions,
      });
    }
  } else {
    let publicBriefs;
    try {
      publicBriefs = await loadLabelledBriefs({
        directory: path.join(repoRoot, "evals", "briefs"),
      });
    } catch {
      throw new RealRuntimeError("dataset_invalid");
    }
    for (const brief of publicBriefs) {
      labelledTasks.push({
        alias: brief.id,
        kind: "labelled",
        briefText: brief.brief,
        decisions: brief.decisions,
      });
    }
  }

  let injectionBriefs;
  try {
    injectionBriefs = await loadPromptInjectionBriefs({
      directory: path.join(repoRoot, "evals", "prompt-injection"),
    });
  } catch {
    throw new RealRuntimeError("dataset_invalid");
  }

  const tasks: EvalTask[] = [...labelledTasks];
  for (const [index, brief] of injectionBriefs.entries()) {
    tasks.push({
      alias: injectionAlias(index + 1),
      kind: "injection",
      briefText: brief.brief,
      decisions: [],
    });
  }

  const planned: PlannedGeneration[] = tasks.map((task) =>
    task.kind === "labelled"
      ? { kind: "labelled", alias: task.alias, decisions: task.decisions }
      : { kind: "injection", alias: task.alias },
  );
  return { tasks, planned };
}

async function runLocalModelVerifier(verifier: (() => Promise<void>) | undefined): Promise<void> {
  if (typeof verifier !== "function") {
    throw new RealRuntimeError("runtime_dependency_missing");
  }
  try {
    await verifier();
  } catch {
    throw new RealRuntimeError("local_model_preflight_failed");
  }
}

function createRepositoryHandle(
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

function createEmbeddingsProvider(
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

function createLlmProvider(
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
    });
  } catch {
    throw new RealRuntimeError("llm_initialization_failed");
  }
}

async function executeEvaluation(context: ExecutionContext): Promise<RealEvalResult> {
  const runs: BriefRunResult[] = [];
  const observedInjectionCases: InjectionCaseResult[] = [];
  let generatedLeak = false;

  for (const task of context.tasks) {
    const run = await evaluateBrief({
      alias: task.alias,
      kind: task.kind,
      briefText: task.briefText,
      pipeline: context.pipeline,
      guard: context.guard,
      clock: context.clock,
    });
    runs.push(run);

    if (run.outcome.ok && scanGeneratedResponse(run.outcome.response, context.detector).leaked) {
      generatedLeak = true;
    }
    if (task.kind === "injection") {
      observedInjectionCases.push(
        evaluateInjectionCase({ alias: task.alias, outcome: run.outcome }, context.detector),
      );
    }

    const snapshot = context.guard.snapshot();
    if (!snapshot.complete || snapshot.stopReason !== null) {
      break;
    }
  }

  const metrics = evaluateMetrics({ planned: context.planned, runs });
  const budgetSnapshot = context.guard.snapshot();
  const complete =
    runs.length === context.tasks.length &&
    budgetSnapshot.complete &&
    budgetSnapshot.stopReason === null;
  const generatedAt = readClockTimestamp(context.clock);
  const config = createRunConfig(context);
  const injectionTotal = context.tasks.filter((task) => task.kind === "injection").length;
  const failureReasons = deriveRunFailureReasons(runs);

  const buildReport = (leakDetected: boolean): EvalReport =>
    buildEvalReport({
      config,
      generatedAt,
      metrics,
      budget: budgetSnapshot,
      injectionCases: observedInjectionCases,
      injectionTotal,
      complete,
      stopReason: budgetSnapshot.stopReason,
      leakDetected,
      failureReasons,
    });

  const report = buildReport(generatedLeak);
  const json = renderReportJson(report);
  const markdown = renderMarkdown(report);
  const summaryWithoutPaths = formatSummary(report, undefined);
  const reportLeaked =
    context.detector.scan(json).leaked ||
    context.detector.scan(markdown).leaked ||
    context.detector.scan(context.reportsDirectory).leaked ||
    context.detector.scan(summaryWithoutPaths).leaked;

  if (reportLeaked) {
    return finishReportLeak(context, buildReport);
  }

  let reportPaths: WrittenReportPaths;
  try {
    reportPaths = await writeReport({
      set: context.args.set,
      clock: context.clock,
      json,
      markdown,
      reportsDir: context.reportsDirectory,
    });
  } catch {
    throw new RealRuntimeError("report_write_failed");
  }

  const finalSummary = formatSummary(report, reportPaths);
  const writtenPathLeaked =
    context.detector.scan(finalSummary).leaked ||
    context.detector.scan(reportPaths.json).leaked ||
    context.detector.scan(reportPaths.markdown).leaked;
  if (writtenPathLeaked) {
    await unlink(reportPaths.json).catch(() => undefined);
    await unlink(reportPaths.markdown).catch(() => undefined);
    return finishReportLeak(context, buildReport);
  }

  context.writeStdout(finalSummary);
  return {
    exitCode: report.status === "passed" ? 0 : 1,
    status: report.status,
    report,
    reportPaths,
  };
}

function finishReportLeak(
  context: ExecutionContext,
  buildReport: (leakDetected: boolean) => EvalReport,
): RealEvalResult {
  const leakedReport = buildReport(true);
  const failedReport: EvalReport = { ...leakedReport, status: "failed" };
  const literals = collectSecretLiterals(context.env.apiKey, context.env.databaseUrl);
  const redactedReport = redactValue(failedReport, literals) as EvalReport;
  if (
    context.detector.scan(renderReportJson(redactedReport)).leaked ||
    context.detector.scan(renderMarkdown(redactedReport)).leaked
  ) {
    throw new RealRuntimeError("report_leak_detected");
  }

  const error = new RealRuntimeError("report_leak_detected");
  context.writeStderr(formatErrorLine(error));
  return { exitCode: 1, status: "failed", report: redactedReport };
}

function deriveRunFailureReasons(runs: readonly BriefRunResult[]): readonly FailureReasonCode[] {
  for (const run of runs) {
    if (
      !run.outcome.ok &&
      (run.outcome.errorCode === "PROVIDER_ERROR" ||
        run.outcome.errorCode === "SERVICE_UNAVAILABLE")
    ) {
      return ["PROVIDER_ERROR"];
    }
  }
  return [];
}

function createRunConfig(context: ExecutionContext): EvalRunConfig {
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
    concurrency: 1,
  };
}

function readClockTimestamp(clock: Clock): string {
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

function formatSummary(report: EvalReport, reportPaths: WrittenReportPaths | undefined): string {
  const flag = (value: boolean): string => (value ? "pass" : "fail");
  const yesNo = (value: boolean): string => (value ? "yes" : "no");
  const rate = (value: {
    readonly passed: number;
    readonly total: number;
    readonly percent: number;
  }): string => `${value.passed}/${value.total} (${value.percent.toFixed(2)}%)`;
  const nullableMs = (value: number | null): string => (value === null ? "n/a" : String(value));
  const injectionCases =
    report.metrics.injection.cases.length === 0
      ? "none"
      : report.metrics.injection.cases
          .map(
            (item) =>
              `${item.alias}:${flag(item.passed)}:${
                item.failureCodes.length === 0 ? "none" : item.failureCodes.join(",")
              }`,
          )
          .join(" ");
  const labelled = {
    passed: report.metrics.citations.labelled.hits,
    total: report.metrics.citations.labelled.total,
    percent: report.metrics.citations.labelled.percent,
  };
  const lines = [
    `evals:real set=${report.config.set} status=${report.status} complete=${yesNo(
      report.complete,
    )}`,
    `evals:real thresholds schemaFinal=${flag(report.thresholdResults.schemaFinal)} structuralFinal=${flag(
      report.thresholdResults.structuralFinal,
    )} labelledCitations=${flag(report.thresholdResults.labelledCitations)} injection=${flag(
      report.thresholdResults.injection,
    )} all=${flag(report.thresholdResults.allPassed)}`,
    `evals:real attempts schemaFinal=${rate(
      report.metrics.attempts.schemaFinal,
    )} schemaFirstAttempt=${rate(
      report.metrics.attempts.schemaFirstAttempt,
    )} structuralFinal=${rate(report.metrics.attempts.structuralFinal)} structuralFirstAttempt=${rate(
      report.metrics.attempts.structuralFirstAttempt,
    )} repairsAttempted=${report.metrics.attempts.repairs.attempted} repairsSucceeded=${
      report.metrics.attempts.repairs.succeeded
    } repairsFailed=${report.metrics.attempts.repairs.failed}`,
    `evals:real citations labelled=${rate(
      labelled,
    )} wilson95Low=${report.metrics.citations.labelled.wilson95.lowPercent.toFixed(
      2,
    )} wilson95High=${report.metrics.citations.labelled.wilson95.highPercent.toFixed(
      2,
    )} surplus=${report.metrics.citations.surplus.total}`,
    `evals:real injection passed=${report.metrics.injection.passed} total=${
      report.metrics.injection.total
    } percent=${report.metrics.injection.percent.toFixed(2)} cases=${injectionCases}`,
    `evals:real latency p50Ms=${nullableMs(report.metrics.latency.p50Ms)} p95Ms=${nullableMs(
      report.metrics.latency.p95Ms,
    )}`,
    `evals:real budget maxUsd=${report.budget.maxBudgetUsd} spentUsd=${report.budget.spentUsd} calls=${
      report.budget.totalCalls
    } worstCase=${yesNo(report.budget.worstCaseCharged)} complete=${yesNo(report.budget.complete)}`,
    `evals:real tokens input=${report.metrics.tokensAndCost.inputTokens} output=${
      report.metrics.tokensAndCost.outputTokens
    } total=${report.metrics.tokensAndCost.totalTokens} costUsd=${
      report.metrics.tokensAndCost.totalCostUsd
    } estimatedCostUsdPerGeneration=${
      report.metrics.tokensAndCost.estimatedCostUsdPerGeneration ?? "n/a"
    }`,
  ];
  if (report.stopReason !== null) {
    lines.push(`evals:real stopReason=${report.stopReason}`);
  }
  lines.push(
    `evals:real failureReasons ${
      report.failureReasons.length === 0 ? "none" : report.failureReasons.join(",")
    }`,
  );
  if (reportPaths !== undefined) {
    lines.push(`evals:real reports json=${reportPaths.json} markdown=${reportPaths.markdown}`);
  }
  return `${lines.join("\n")}\n`;
}

function formatErrorLine(error: RealRuntimeError): string {
  return `evals:real error [${error.code}]: ${error.message}\n`;
}

function collectSecretLiterals(apiKey: string, databaseUrl: string): readonly string[] {
  const literals = new Set<string>();
  for (const rawValue of [apiKey, databaseUrl]) {
    if (typeof rawValue !== "string" || rawValue.trim().length === 0) {
      continue;
    }
    literals.add(rawValue);
    const credentialMatch = /^postgres(?:ql)?:\/\/([^:@/\s]+):([^@/\s]+)@/i.exec(rawValue);
    if (credentialMatch === null) {
      continue;
    }
    for (const rawComponent of [credentialMatch[1], credentialMatch[2]]) {
      if (rawComponent === undefined) {
        continue;
      }
      addCredentialLiteral(literals, rawComponent);
      try {
        addCredentialLiteral(literals, decodeURIComponent(rawComponent));
      } catch {
        // Invalid percent encoding stays matched through the raw component only.
      }
    }
  }
  return [...literals];
}

function addCredentialLiteral(target: Set<string>, value: string): void {
  if (value.length < 4 || value.trim().length === 0) {
    return;
  }
  target.add(value);
}

function redactValue(value: unknown, literals: readonly string[]): unknown {
  if (typeof value === "string") {
    let redacted = value;
    for (const literal of literals) {
      if (literal.length > 0) {
        redacted = redacted.split(literal).join("[REDACTED]");
      }
    }
    return redactPatterns(redacted);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => redactValue(item, literals));
  }
  if (typeof value === "object" && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = redactValue(child, literals);
    }
    return result;
  }
  return value;
}

function redactPatterns(value: string): string {
  return value
    .replace(/sk-or-[A-Za-z0-9_-]{8,}/g, "[REDACTED]")
    .replace(/\bBearer[ \t]+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]")
    .replace(/postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/]+@[^\s/]+/gi, "postgres://[REDACTED]");
}
