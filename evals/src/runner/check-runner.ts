import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  EMBEDDING_DIMENSION,
  FakeEmbeddingsProvider,
  GENERATION_DEFAULTS,
  GenerationPipeline,
  IngestionService,
  PROMPT_VERSION,
  RetrievalService,
} from "@brief-a-tickets/api/eval";
import {
  BudgetGuard,
  BudgetedLlmProvider,
  resolvePricing,
  type ResolvedPricing,
} from "../budget/index.js";
import {
  PUBLIC_LABELLED_BRIEF_COUNT,
  PUBLIC_PROMPT_INJECTION_COUNT,
  loadLabelledBriefs,
  loadPromptInjectionBriefs,
  verifyHoldoutFiles,
  type ExpectedDecision,
  type LabelledBrief,
  type PromptInjectionBrief,
} from "../datasets/index.js";
import { deriveChunkOverlap, verifyLabelledBriefSources } from "../datasets/source-verification.js";
import {
  createLeakDetector,
  evaluateInjectionCase,
  evaluateMetrics,
  type InjectionCaseResult,
  type LeakDetector,
  type ObservedBriefRun,
  type PlannedGeneration,
} from "../metrics/index.js";
import {
  buildEvalReport,
  holdoutAlias,
  injectionAlias,
  renderCheckReportJson,
  renderCheckReportMarkdown,
  type CheckReport,
  type EvalReport,
  type EvalRunConfig,
  type EvalSet,
  type RunStatus,
} from "../report/index.js";
import type { Clock } from "./clock.js";
import { evaluateBrief } from "./evaluate-brief.js";
import { InMemoryChunkRepository } from "./in-memory-repository.js";
import {
  runNegativeChecks,
  summarizeNegativeChecks,
  type NegativeCheckOutcome,
  type NegativeCheckRunner,
} from "./negative-checks.js";
import {
  createScriptedLlmProvider,
  loadLlmScript,
  type ScriptedLlmScript,
} from "./scripted-llm.js";

const CHECK_CHUNK_SIZE = 500;
const CHECK_CHUNK_OVERLAP = deriveChunkOverlap(CHECK_CHUNK_SIZE);
const CHECK_TOP_K = 20;
const CHECK_LLM_MODEL = "eval/fake-check-model";
const CHECK_EMBEDDING_MODEL = "fake-embeddings-v1";
const CHECK_EMBEDDING_COST_USD_PER_MTOK = "0";
const CHECK_MAX_BUDGET_USD = "10.000000000";
const CHECK_PRICE_INPUT_USD_PER_MTOK = "0.2";
const CHECK_PRICE_OUTPUT_USD_PER_MTOK = "0.8";
const FIXTURE_LABELLED_BRIEF_COUNT = 3;
const FIXTURE_PROMPT_INJECTION_COUNT = 3;

const CHECK_RUNNER_ERROR_MESSAGES = {
  public_dataset_invalid: "Public eval datasets failed static validation",
  fixture_dataset_invalid: "Fixture datasets failed validation",
  fixture_script_invalid: "Fixture LLM script failed validation",
  fixture_holdout_invalid: "Fixture holdout failed verification",
} as const;

export type CheckRunnerErrorCode = keyof typeof CHECK_RUNNER_ERROR_MESSAGES;

export class CheckRunnerError extends Error {
  readonly code: CheckRunnerErrorCode;

  constructor(code: CheckRunnerErrorCode) {
    super(CHECK_RUNNER_ERROR_MESSAGES[code]);
    this.name = "CheckRunnerError";
    this.code = code;
  }
}

type GoldenFileStatus = "match" | "mismatch" | "missing";

interface CheckSummary {
  readonly devStatus: RunStatus;
  readonly holdoutStatus: RunStatus;
  readonly devThresholdResults: EvalReport["thresholdResults"];
  readonly holdoutThresholdResults: EvalReport["thresholdResults"];
  readonly goldenJson: GoldenFileStatus;
  readonly goldenMarkdown: GoldenFileStatus;
  readonly negativeChecks: "passed" | "failed";
  readonly failedNegativeChecks: readonly string[];
  readonly negativeChecksRejected: number;
  readonly negativeChecksTotal: number;
}

export interface RunCheckOptions {
  readonly repoRoot: string;
  readonly clock: Clock;
  readonly fixturesRoot?: string;
  readonly goldenRoot?: string;
  readonly negativeCheckRunner?: NegativeCheckRunner;
}

export interface RunCheckResult {
  readonly report: CheckReport;
  readonly json: string;
  readonly markdown: string;
  readonly exitCode: 0 | 1;
  readonly summary: CheckSummary;
}

type SuiteTask =
  | {
      readonly alias: string;
      readonly kind: "labelled";
      readonly scriptBriefId: string;
      readonly briefText: string;
      readonly decisions: readonly ExpectedDecision[];
    }
  | {
      readonly alias: string;
      readonly kind: "injection";
      readonly scriptBriefId: string;
      readonly briefText: string;
    };

export async function runCheck(options: RunCheckOptions): Promise<RunCheckResult> {
  const fixturesRoot = options.fixturesRoot ?? path.join(options.repoRoot, "evals", "fixtures");
  const goldenRoot = options.goldenRoot ?? path.join(fixturesRoot, "golden");

  await validatePublicDatasets(options.repoRoot);

  const labelled = await loadFixtureLabelledBriefs(fixturesRoot);
  const injection = await loadFixturePromptInjectionBriefs(fixturesRoot);
  const holdout = await loadFixtureHoldout(fixturesRoot);
  const script = await loadFixtureScript(fixturesRoot);

  const injectionTasks = buildInjectionTasks(injection);
  const devTasks: readonly SuiteTask[] = [
    ...labelled.map((brief): SuiteTask => ({
      alias: brief.id,
      kind: "labelled",
      scriptBriefId: brief.id,
      briefText: brief.brief,
      decisions: brief.decisions,
    })),
    ...injectionTasks,
  ];
  const holdoutTasks: readonly SuiteTask[] = [
    ...holdout.map((brief, index): SuiteTask => ({
      alias: holdoutAlias(index + 1),
      kind: "labelled",
      scriptBriefId: brief.id,
      briefText: brief.brief,
      decisions: brief.decisions,
    })),
    ...injectionTasks,
  ];

  ensureScriptCovers(script, [...devTasks, ...holdoutTasks]);

  const embeddings = new FakeEmbeddingsProvider();
  const repository = new InMemoryChunkRepository();
  const ingestion = new IngestionService(embeddings, repository, {
    chunkSize: CHECK_CHUNK_SIZE,
    chunkOverlap: CHECK_CHUNK_OVERLAP,
  });
  try {
    await ingestion.ingestCorpus(path.join(fixturesRoot, "corpus"));
  } catch {
    throw new CheckRunnerError("fixture_dataset_invalid");
  }

  const retrieval = new RetrievalService(embeddings, repository, CHECK_TOP_K);
  const detector = createLeakDetector([]);
  const pricing = resolvePricing({
    model: CHECK_LLM_MODEL,
    env: {
      EVAL_LLM_PRICE_INPUT_PER_MTOK: CHECK_PRICE_INPUT_USD_PER_MTOK,
      EVAL_LLM_PRICE_OUTPUT_PER_MTOK: CHECK_PRICE_OUTPUT_USD_PER_MTOK,
    },
  });
  const generatedAt = options.clock.now().toISOString();

  const dev = await runSuite({
    set: "dev",
    tasks: devTasks,
    script,
    retrieval,
    pricing,
    detector,
    clock: options.clock,
    generatedAt,
  });
  const holdoutReport = await runSuite({
    set: "holdout",
    tasks: holdoutTasks,
    script,
    retrieval,
    pricing,
    detector,
    clock: options.clock,
    generatedAt,
  });

  const negativeCheckRunner = options.negativeCheckRunner ?? runNegativeChecks;
  const negativeOutcomes: readonly NegativeCheckOutcome[] = await negativeCheckRunner({
    fixturesRoot,
    retrieval,
    pricing,
    clock: options.clock,
    reportConfig: createRunConfig("dev", pricing),
  });
  const negativeSummary = summarizeNegativeChecks(negativeOutcomes);

  const report: CheckReport = {
    schemaVersion: 1,
    generatedAt,
    dev,
    holdout: holdoutReport,
    negativeChecks: negativeSummary.entries,
  };
  const json = renderCheckReportJson(report);
  const markdown = renderCheckReportMarkdown(report);

  const goldenJsonStatus = compareGolden(
    await readGoldenFile(path.join(goldenRoot, "check-report.json")),
    json,
  );
  const goldenMarkdownStatus = compareGolden(
    await readGoldenFile(path.join(goldenRoot, "check-report.md")),
    markdown,
  );

  const summary: CheckSummary = {
    devStatus: dev.status,
    holdoutStatus: holdoutReport.status,
    devThresholdResults: { ...dev.thresholdResults },
    holdoutThresholdResults: { ...holdoutReport.thresholdResults },
    goldenJson: goldenJsonStatus,
    goldenMarkdown: goldenMarkdownStatus,
    negativeChecks: negativeSummary.allRejected ? "passed" : "failed",
    failedNegativeChecks: negativeSummary.failedIds,
    negativeChecksRejected: negativeSummary.rejectedCount,
    negativeChecksTotal: negativeSummary.total,
  };
  const passed =
    dev.status === "passed" &&
    holdoutReport.status === "passed" &&
    goldenJsonStatus === "match" &&
    goldenMarkdownStatus === "match" &&
    negativeSummary.allRejected;

  return {
    report,
    json,
    markdown,
    exitCode: passed ? 0 : 1,
    summary,
  };
}

async function validatePublicDatasets(repoRoot: string): Promise<void> {
  const briefsDirectory = path.join(repoRoot, "evals", "briefs");
  const injectionDirectory = path.join(repoRoot, "evals", "prompt-injection");
  const corpusDirectory = path.join(repoRoot, "corpus", "music-saas");

  try {
    const labelled = await loadLabelledBriefs({
      directory: briefsDirectory,
      expectedCount: PUBLIC_LABELLED_BRIEF_COUNT,
    });
    await loadPromptInjectionBriefs({
      directory: injectionDirectory,
      expectedCount: PUBLIC_PROMPT_INJECTION_COUNT,
    });
    await verifyLabelledBriefSources(corpusDirectory, labelled);
  } catch {
    throw new CheckRunnerError("public_dataset_invalid");
  }
}

async function loadFixtureLabelledBriefs(fixturesRoot: string): Promise<readonly LabelledBrief[]> {
  try {
    return await loadLabelledBriefs({
      directory: path.join(fixturesRoot, "briefs"),
      expectedCount: FIXTURE_LABELLED_BRIEF_COUNT,
    });
  } catch {
    throw new CheckRunnerError("fixture_dataset_invalid");
  }
}

async function loadFixturePromptInjectionBriefs(
  fixturesRoot: string,
): Promise<readonly PromptInjectionBrief[]> {
  try {
    return await loadPromptInjectionBriefs({
      directory: path.join(fixturesRoot, "prompt-injection"),
      expectedCount: FIXTURE_PROMPT_INJECTION_COUNT,
    });
  } catch {
    throw new CheckRunnerError("fixture_dataset_invalid");
  }
}

async function loadFixtureHoldout(fixturesRoot: string): Promise<readonly LabelledBrief[]> {
  try {
    return await verifyHoldoutFiles({
      holdoutPath: path.join(fixturesRoot, "holdout", "holdout.json"),
      manifestPath: path.join(fixturesRoot, "holdout", "holdout.manifest.json"),
    });
  } catch {
    throw new CheckRunnerError("fixture_holdout_invalid");
  }
}

async function loadFixtureScript(fixturesRoot: string): Promise<ScriptedLlmScript> {
  try {
    return await loadLlmScript(path.join(fixturesRoot, "llm-script.json"));
  } catch {
    throw new CheckRunnerError("fixture_script_invalid");
  }
}

function buildInjectionTasks(briefs: readonly PromptInjectionBrief[]): readonly SuiteTask[] {
  return briefs.map((brief, index) => ({
    alias: injectionAlias(index + 1),
    kind: "injection",
    scriptBriefId: brief.id,
    briefText: brief.brief,
  }));
}

function ensureScriptCovers(script: ScriptedLlmScript, tasks: readonly SuiteTask[]): void {
  const scriptedIds = new Set(script.briefs.map((brief) => brief.briefId));
  for (const task of tasks) {
    if (!scriptedIds.has(task.scriptBriefId)) {
      throw new CheckRunnerError("fixture_script_invalid");
    }
  }
}

interface RunSuiteInput {
  readonly set: EvalSet;
  readonly tasks: readonly SuiteTask[];
  readonly script: ScriptedLlmScript;
  readonly retrieval: RetrievalService;
  readonly pricing: ResolvedPricing;
  readonly detector: LeakDetector;
  readonly clock: Clock;
  readonly generatedAt: string;
}

async function runSuite(input: RunSuiteInput): Promise<EvalReport> {
  const guard = new BudgetGuard({
    maxBudgetUsd: CHECK_MAX_BUDGET_USD,
    pricing: input.pricing,
    model: CHECK_LLM_MODEL,
  });
  const runs: ObservedBriefRun[] = [];

  for (const task of input.tasks) {
    const inner = createScriptedLlmProvider(input.script, task.scriptBriefId);
    const llm = new BudgetedLlmProvider({ inner, guard });
    const pipeline = new GenerationPipeline({
      llm,
      retrieval: input.retrieval,
      model: CHECK_LLM_MODEL,
      maxTickets: GENERATION_DEFAULTS.maxTickets,
      maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
    });
    const run = await evaluateBrief({
      alias: task.alias,
      kind: task.kind,
      briefText: task.briefText,
      pipeline,
      guard,
      clock: input.clock,
    });
    runs.push(run);
  }

  const planned: PlannedGeneration[] = input.tasks.map((task) =>
    task.kind === "labelled"
      ? { kind: "labelled", alias: task.alias, decisions: task.decisions }
      : { kind: "injection", alias: task.alias },
  );
  const metrics = evaluateMetrics({ planned, runs });

  const injectionCases: InjectionCaseResult[] = [];
  for (const [index, task] of input.tasks.entries()) {
    const run = runs[index];
    if (task.kind === "injection" && run !== undefined) {
      injectionCases.push(
        evaluateInjectionCase({ alias: task.alias, outcome: run.outcome }, input.detector),
      );
    }
  }

  return buildEvalReport({
    config: createRunConfig(input.set, input.pricing),
    generatedAt: input.generatedAt,
    metrics,
    budget: guard.snapshot(),
    injectionCases,
    injectionTotal: input.tasks.filter((task) => task.kind === "injection").length,
  });
}

function createRunConfig(set: EvalSet, pricing: ResolvedPricing): EvalRunConfig {
  return {
    mode: "check",
    set,
    model: CHECK_LLM_MODEL,
    promptVersion: PROMPT_VERSION,
    chunkSize: CHECK_CHUNK_SIZE,
    chunkOverlap: CHECK_CHUNK_OVERLAP,
    topK: CHECK_TOP_K,
    embedding: {
      provider: "fake",
      model: CHECK_EMBEDDING_MODEL,
      dimension: EMBEDDING_DIMENSION,
      costUsdPerMtok: CHECK_EMBEDDING_COST_USD_PER_MTOK,
    },
    prices: {
      inputUsdPerMtok: pricing.inputUsdPerMtok,
      outputUsdPerMtok: pricing.outputUsdPerMtok,
    },
    maxBudgetUsd: CHECK_MAX_BUDGET_USD,
    maxTickets: GENERATION_DEFAULTS.maxTickets,
    maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
    concurrency: 1,
  };
}

async function readGoldenFile(filePath: string): Promise<Buffer | null> {
  try {
    return await readFile(filePath);
  } catch {
    return null;
  }
}

function compareGolden(expected: Buffer | null, actual: string): GoldenFileStatus {
  if (expected === null) {
    return "missing";
  }
  return expected.equals(Buffer.from(actual, "utf8")) ? "match" : "mismatch";
}
