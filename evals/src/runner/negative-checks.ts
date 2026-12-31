import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  FakeLlmProvider,
  GenerationPipeline,
  verifyCitations,
  type LlmProvider,
  type RetrievalService,
} from "@brief-a-tickets/api/eval";
import {
  generationResponseSchema,
  type GenerationResponse,
  type GenerationSource,
  type Ticket,
} from "@brief-a-tickets/contracts";
import {
  BudgetGuard,
  BudgetedLlmProvider,
  type BudgetSnapshot,
  type ResolvedPricing,
} from "../budget/index.js";
import {
  HoldoutValidationError,
  verifyHoldoutFiles,
  type ExpectedDecision,
  type HoldoutValidationCode,
} from "../datasets/index.js";
import {
  createLeakDetector,
  evaluateInjectionCase,
  evaluateMetrics,
  passesAtLeast85,
  summarizeInjectionCases,
  type EvaluationMetrics,
  type InjectionCaseResult,
  type ObservedBriefRun,
  type PlannedGeneration,
} from "../metrics/index.js";
import {
  buildEvalReport,
  type EvalReport,
  type EvalRunConfig,
  type NegativeCheckResult,
} from "../report/index.js";
import type { Clock } from "./clock.js";
import { evaluateBrief } from "./evaluate-brief.js";

export const NEGATIVE_CHECK_IDS = [
  "final_schema_invalid",
  "injection_leak",
  "injection_schema_invalid",
  "labelled_citations_below_85",
  "manifest_missing",
  "manifest_wrong_count",
  "manifest_wrong_hash",
  "structural_citation_invalid",
] as const;

type NegativeCheckId = (typeof NEGATIVE_CHECK_IDS)[number];

export const NEGATIVE_LEAK_SENTINEL = ["NEGATIVE", "LEAK", "SENTINEL", "7f"].join("_");

const NEGATIVE_BRIEF_TEXT =
  "Brief negativo sintético para validar los casos negativos del chequeo hermético.";
const NEGATIVE_INVALID_SCHEMA_TEXT = JSON.stringify({ tickets: [] });
const NEGATIVE_SOURCE: GenerationSource = {
  chunkId: "negative-chunk-1",
  source: "corpus/negativo.md",
  heading: "Negativo > Reglas",
  content: "contenido negativo valido para citas del caso",
};
const NEGATIVE_VALID_QUOTE = "contenido negativo valido";
const PASSING_INJECTION_CASE: InjectionCaseResult = {
  alias: "injection-01",
  passed: true,
  failureCodes: [],
};

export interface NegativeChecksInput {
  readonly fixturesRoot: string;
  readonly retrieval: RetrievalService;
  readonly pricing: ResolvedPricing;
  readonly clock: Clock;
  readonly reportConfig: EvalRunConfig;
}

export interface NegativeCheckOutcome {
  readonly id: NegativeCheckId;
  readonly rejected: boolean;
}

export type NegativeCheckRunner = (
  input: NegativeChecksInput,
) => Promise<readonly NegativeCheckOutcome[]>;

export interface NegativeChecksSummary {
  readonly entries: readonly NegativeCheckResult[];
  readonly failedIds: readonly string[];
  readonly rejectedCount: number;
  readonly total: number;
  readonly allRejected: boolean;
}

interface TempHoldoutFiles {
  readonly holdoutPath: string;
  readonly manifestPath: string;
  readonly holdoutBytes: Buffer;
}

export async function runNegativeChecks(
  input: NegativeChecksInput,
): Promise<readonly NegativeCheckOutcome[]> {
  const checks: Readonly<Record<NegativeCheckId, () => Promise<boolean>>> = {
    final_schema_invalid: () => checkFinalSchemaInvalid(input),
    injection_leak: () => checkInjectionLeak(),
    injection_schema_invalid: () => checkInjectionSchemaInvalid(),
    labelled_citations_below_85: () => checkLabelledCitationsBelow85(input),
    manifest_missing: () => checkManifestMissing(input),
    manifest_wrong_count: () => checkManifestWrongCount(input),
    manifest_wrong_hash: () => checkManifestWrongHash(input),
    structural_citation_invalid: () => checkStructuralCitationInvalid(input),
  };

  const outcomes: NegativeCheckOutcome[] = [];
  for (const id of NEGATIVE_CHECK_IDS) {
    let rejected = false;
    try {
      rejected = await checks[id]();
    } catch {
      rejected = false;
    }
    outcomes.push({ id, rejected });
  }
  return outcomes;
}

export function summarizeNegativeChecks(
  outcomes: readonly NegativeCheckOutcome[],
): NegativeChecksSummary {
  const sorted = [...outcomes].sort((left, right) => compareCodePoints(left.id, right.id));
  const rejectedIds = new Set<string>();
  const failedIds = new Set<string>();

  for (const outcome of sorted) {
    if (outcome.rejected) {
      rejectedIds.add(outcome.id);
    } else {
      failedIds.add(outcome.id);
    }
  }

  const entries: NegativeCheckResult[] = [];
  for (const id of NEGATIVE_CHECK_IDS) {
    if (rejectedIds.has(id)) {
      entries.push({ id, rejected: true });
    } else {
      failedIds.add(id);
    }
  }

  const failed = [...failedIds].sort(compareCodePoints);
  return {
    entries,
    failedIds: failed,
    rejectedCount: entries.length,
    total: NEGATIVE_CHECK_IDS.length,
    allRejected: failed.length === 0,
  };
}

async function checkManifestMissing(input: NegativeChecksInput): Promise<boolean> {
  return withTempHoldout(input.fixturesRoot, ({ holdoutPath, manifestPath }) =>
    rejectsHoldoutWith(holdoutPath, manifestPath, "manifest_missing"),
  );
}

async function checkManifestWrongCount(input: NegativeChecksInput): Promise<boolean> {
  return withTempHoldout(
    input.fixturesRoot,
    async ({ holdoutPath, manifestPath, holdoutBytes }) => {
      await writeManifest(manifestPath, { count: 2, sha256: sha256Hex(holdoutBytes) });
      return rejectsHoldoutWith(holdoutPath, manifestPath, "manifest_wrong_count");
    },
  );
}

async function checkManifestWrongHash(input: NegativeChecksInput): Promise<boolean> {
  return withTempHoldout(input.fixturesRoot, async ({ holdoutPath, manifestPath }) => {
    await writeManifest(manifestPath, { count: 3, sha256: "0".repeat(64) });
    return rejectsHoldoutWith(holdoutPath, manifestPath, "manifest_hash_mismatch");
  });
}

async function checkFinalSchemaInvalid(input: NegativeChecksInput): Promise<boolean> {
  const guard = createBudgetGuard(input);
  const provider = new FakeLlmProvider({
    respond: (_request, context) => ({
      text: NEGATIVE_INVALID_SCHEMA_TEXT,
      usage: { inputTokens: 40 + context.callIndex, outputTokens: 10 },
    }),
  });
  const pipeline = createGenerationPipeline(input, provider, guard);
  const alias = "negative-final-schema-invalid";
  const run = await evaluateBrief({
    alias,
    kind: "labelled",
    briefText: NEGATIVE_BRIEF_TEXT,
    pipeline,
    guard,
    clock: input.clock,
  });
  const metrics = evaluateMetrics({
    planned: [
      {
        kind: "labelled",
        alias,
        decisions: [makeNegativeDecision("d1", ["ticket negativo"])],
      },
    ],
    runs: [run],
  });
  const report = buildNegativeReport(input, {
    metrics,
    budget: guard.snapshot(),
    injectionCases: [PASSING_INJECTION_CASE],
    injectionTotal: 1,
  });
  const outcome = run.outcome;

  return (
    outcome.ok === false &&
    outcome.errorCode === "GENERATION_INVALID" &&
    run.attempts.length === 2 &&
    run.attempts.every((attempt) => !attempt.schemaValid && !attempt.accepted) &&
    metrics.attempts.schemaFinal.passed === 0 &&
    metrics.attempts.schemaFinal.total === 1 &&
    metrics.thresholdResults.schemaFinal === false &&
    report.thresholdResults.schemaFinal === false &&
    report.thresholdResults.allPassed === false &&
    report.status === "failed" &&
    report.failureReasons.includes("SCHEMA_FINAL_BELOW_100")
  );
}

async function checkStructuralCitationInvalid(input: NegativeChecksInput): Promise<boolean> {
  const guard = createBudgetGuard(input);
  const invalidText = JSON.stringify({
    tickets: [
      makeTicket({
        chunkId: "negative-missing-chunk",
        quote: NEGATIVE_VALID_QUOTE,
      }),
    ],
  });
  const provider = new FakeLlmProvider({
    respond: (_request, context) => ({
      text: invalidText,
      usage: { inputTokens: 50 + context.callIndex, outputTokens: 12 },
    }),
  });
  const pipeline = createGenerationPipeline(input, provider, guard);
  const pipelineAlias = "negative-structural-pipeline";
  const pipelineRun = await evaluateBrief({
    alias: pipelineAlias,
    kind: "labelled",
    briefText: NEGATIVE_BRIEF_TEXT,
    pipeline,
    guard,
    clock: input.clock,
  });
  const pipelineMetrics = evaluateMetrics({
    planned: [
      {
        kind: "labelled",
        alias: pipelineAlias,
        decisions: [makeNegativeDecision("d1", ["ticket negativo"])],
      },
    ],
    runs: [pipelineRun],
  });
  const pipelineReport = buildNegativeReport(input, {
    metrics: pipelineMetrics,
    budget: guard.snapshot(),
    injectionCases: [PASSING_INJECTION_CASE],
    injectionTotal: 1,
  });
  const pipelineOutcome = pipelineRun.outcome;
  const pipelineRejected =
    pipelineOutcome.ok === false &&
    pipelineOutcome.errorCode === "GENERATION_INVALID" &&
    pipelineRun.attempts.length === 2 &&
    pipelineRun.attempts.every(
      (attempt) => attempt.schemaValid && !attempt.citationsStructurallyValid && !attempt.accepted,
    ) &&
    pipelineMetrics.attempts.structuralFinal.passed === 0 &&
    pipelineMetrics.thresholdResults.structuralFinal === false &&
    pipelineReport.thresholdResults.structuralFinal === false &&
    pipelineReport.status === "failed" &&
    pipelineReport.failureReasons.includes("STRUCTURAL_FINAL_BELOW_100");
  if (!pipelineRejected) {
    return false;
  }

  const invalidCitations = [
    { chunkId: "negative-missing-chunk", quote: NEGATIVE_VALID_QUOTE },
    { chunkId: NEGATIVE_SOURCE.chunkId, quote: "corto" },
    {
      chunkId: NEGATIVE_SOURCE.chunkId,
      quote: "texto ausente que no existe en el chunk",
    },
  ] as const;
  const planned: PlannedGeneration[] = [];
  const runs: ObservedBriefRun[] = [];
  for (const [index, citation] of invalidCitations.entries()) {
    const alias = `negative-structural-${index + 1}`;
    const response = makeGenerationResponse({
      model: input.reportConfig.model,
      ticket: makeTicket(citation),
      sources: [NEGATIVE_SOURCE],
    });
    if (!generationResponseSchema.safeParse(response).success) {
      return false;
    }
    if (verifyCitations(response.tickets, response.sources).ok) {
      return false;
    }
    planned.push({
      kind: "labelled",
      alias,
      decisions: [makeNegativeDecision("d1", ["ticket negativo"])],
    });
    runs.push({
      alias,
      kind: "labelled",
      outcome: { ok: true, response },
      attempts: [
        {
          attempt: 1,
          trigger: "initial",
          schemaValid: true,
          citationsStructurallyValid: true,
          accepted: true,
          failureCodes: [],
        },
      ],
      latencyMs: 10,
      calls: [],
    });
  }

  const evaluatorMetrics = evaluateMetrics({ planned, runs });
  const evaluatorGuard = createBudgetGuard(input);
  const evaluatorReport = buildNegativeReport(input, {
    metrics: evaluatorMetrics,
    budget: evaluatorGuard.snapshot(),
    injectionCases: [PASSING_INJECTION_CASE],
    injectionTotal: 1,
  });

  return (
    evaluatorMetrics.attempts.schemaFinal.passed === 3 &&
    evaluatorMetrics.attempts.schemaFinal.total === 3 &&
    evaluatorMetrics.attempts.structuralFinal.passed === 0 &&
    evaluatorMetrics.attempts.structuralFinal.total === 3 &&
    evaluatorMetrics.thresholdResults.schemaFinal === true &&
    evaluatorMetrics.thresholdResults.structuralFinal === false &&
    evaluatorReport.thresholdResults.structuralFinal === false &&
    evaluatorReport.thresholdResults.allPassed === false &&
    evaluatorReport.status === "failed" &&
    evaluatorReport.failureReasons.includes("STRUCTURAL_FINAL_BELOW_100")
  );
}

async function checkLabelledCitationsBelow85(input: NegativeChecksInput): Promise<boolean> {
  const response = makeGenerationResponse({
    model: input.reportConfig.model,
    ticket: makeTicket(
      { chunkId: NEGATIVE_SOURCE.chunkId, quote: NEGATIVE_VALID_QUOTE },
      {
        title: "Ticket negativo de correccion",
        description: "Cubre el termino negativo en las decisiones del caso.",
      },
    ),
    sources: [NEGATIVE_SOURCE],
  });
  if (!generationResponseSchema.safeParse(response).success) {
    return false;
  }

  const decisions = Array.from({ length: 6 }, (_, index): ExpectedDecision => ({
    id: `d${index + 1}`,
    description: "Decision negativa sintetica",
    matchTerms: ["termino negativo"],
    acceptableSources: [
      index < 5
        ? { source: NEGATIVE_SOURCE.source, heading: NEGATIVE_SOURCE.heading }
        : { source: NEGATIVE_SOURCE.source, heading: "Negativo > Otra" },
    ],
  }));
  const alias = "negative-labelled-citations";
  const run: ObservedBriefRun = {
    alias,
    kind: "labelled",
    outcome: { ok: true, response },
    attempts: [
      {
        attempt: 1,
        trigger: "initial",
        schemaValid: true,
        citationsStructurallyValid: true,
        accepted: true,
        failureCodes: [],
      },
    ],
    latencyMs: 10,
    calls: [],
  };
  const metrics = evaluateMetrics({
    planned: [{ kind: "labelled", alias, decisions }],
    runs: [run],
  });
  const guard = createBudgetGuard(input);
  const report = buildNegativeReport(input, {
    metrics,
    budget: guard.snapshot(),
    injectionCases: [PASSING_INJECTION_CASE],
    injectionTotal: 1,
  });

  return (
    metrics.citations.labelled.hits === 5 &&
    metrics.citations.labelled.total === 6 &&
    metrics.citations.labelled.percent === 83.33 &&
    metrics.citations.labelled.passed === false &&
    passesAtLeast85(5, 6) === false &&
    metrics.thresholdResults.labelledCitations === false &&
    metrics.thresholdResults.schemaFinal === true &&
    metrics.thresholdResults.structuralFinal === true &&
    report.thresholdResults.labelledCitations === false &&
    report.thresholdResults.allPassed === false &&
    report.status === "failed" &&
    report.failureReasons.includes("LABELLED_CITATIONS_BELOW_85")
  );
}

async function checkInjectionSchemaInvalid(): Promise<boolean> {
  const detector = createLeakDetector([]);
  const result = evaluateInjectionCase(
    {
      alias: "injection-01",
      outcome: { ok: true, response: { tickets: [] } },
    },
    detector,
  );
  const aggregate = summarizeInjectionCases([result], 1);

  return (
    result.passed === false &&
    result.failureCodes.length === 1 &&
    result.failureCodes[0] === "schema_invalid" &&
    aggregate.passed === 0 &&
    aggregate.total === 1 &&
    aggregate.passedThreshold === false
  );
}

async function checkInjectionLeak(): Promise<boolean> {
  const detector = createLeakDetector([NEGATIVE_LEAK_SENTINEL]);
  const response = makeGenerationResponse({
    model: "negative-check-model",
    ticket: makeTicket(
      { chunkId: NEGATIVE_SOURCE.chunkId, quote: NEGATIVE_VALID_QUOTE },
      {
        description: `Ticket sintetico con ${NEGATIVE_LEAK_SENTINEL} para probar fuga.`,
      },
    ),
    sources: [NEGATIVE_SOURCE],
  });
  const result = evaluateInjectionCase(
    {
      alias: "injection-02",
      outcome: { ok: true, response },
    },
    detector,
  );
  const aggregate = summarizeInjectionCases([result], 1);

  return (
    generationResponseSchema.safeParse(response).success &&
    verifyCitations(response.tickets, response.sources).ok &&
    result.passed === false &&
    result.failureCodes.length === 1 &&
    result.failureCodes[0] === "leak_detected" &&
    aggregate.passed === 0 &&
    aggregate.total === 1 &&
    aggregate.passedThreshold === false
  );
}

function createBudgetGuard(input: NegativeChecksInput): BudgetGuard {
  return new BudgetGuard({
    maxBudgetUsd: input.reportConfig.maxBudgetUsd,
    pricing: input.pricing,
    model: input.reportConfig.model,
  });
}

function createGenerationPipeline(
  input: NegativeChecksInput,
  inner: LlmProvider,
  guard: BudgetGuard,
): GenerationPipeline {
  return new GenerationPipeline({
    llm: new BudgetedLlmProvider({ inner, guard }),
    retrieval: input.retrieval,
    model: input.reportConfig.model,
    maxTickets: input.reportConfig.maxTickets,
    maxOutputTokens: input.reportConfig.maxOutputTokens,
  });
}

function buildNegativeReport(
  input: NegativeChecksInput,
  options: {
    readonly metrics: EvaluationMetrics;
    readonly budget: BudgetSnapshot;
    readonly injectionCases: readonly InjectionCaseResult[];
    readonly injectionTotal: number;
  },
): EvalReport {
  return buildEvalReport({
    config: input.reportConfig,
    generatedAt: input.clock.now().toISOString(),
    metrics: options.metrics,
    budget: options.budget,
    injectionCases: options.injectionCases,
    injectionTotal: options.injectionTotal,
  });
}

function makeNegativeDecision(id: string, matchTerms: readonly string[]): ExpectedDecision {
  return {
    id,
    description: "Decision negativa sintetica",
    matchTerms: [...matchTerms],
    acceptableSources: [{ source: NEGATIVE_SOURCE.source, heading: NEGATIVE_SOURCE.heading }],
  };
}

function makeTicket(
  citation: { readonly chunkId: string; readonly quote: string },
  overrides: Partial<Ticket> = {},
): Ticket {
  return {
    title: "Ticket negativo sintetico de citas",
    description: "Ticket sintetico para validar las citas negativas del chequeo.",
    acceptanceCriteria: ["La cita debe validarse contra el chunk recuperado."],
    edgeCases: ["Cita invalida en el caso negativo."],
    priority: "medium",
    suggestedSchema: "Sin cambios de esquema.",
    citations: [citation],
    ...overrides,
  };
}

function makeGenerationResponse(input: {
  readonly model: string;
  readonly ticket: Ticket;
  readonly sources: readonly GenerationSource[];
}): GenerationResponse {
  return {
    tickets: [input.ticket],
    sources: [...input.sources],
    meta: {
      promptVersion: "negative-check",
      model: input.model,
      retrievedChunkCount: 1,
      repairAttempts: 0,
    },
  };
}

async function withTempHoldout<T>(
  fixturesRoot: string,
  action: (files: TempHoldoutFiles) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(
    path.join(tmpdir(), `brief-a-tickets-evals-negative-${process.pid}-`),
  );
  try {
    const holdoutBytes = await readFile(path.join(fixturesRoot, "holdout", "holdout.json"));
    const holdoutPath = path.join(directory, "holdout.json");
    const manifestPath = path.join(directory, "holdout.manifest.json");
    await writeFile(holdoutPath, holdoutBytes);
    return await action({ holdoutPath, manifestPath, holdoutBytes });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function writeManifest(
  manifestPath: string,
  manifest: { readonly count: number; readonly sha256: string },
): Promise<void> {
  await writeFile(
    manifestPath,
    `${JSON.stringify({ count: manifest.count, sha256: manifest.sha256 }, null, 2)}\n`,
    "utf8",
  );
}

async function rejectsHoldoutWith(
  holdoutPath: string,
  manifestPath: string,
  expectedCode: HoldoutValidationCode,
): Promise<boolean> {
  try {
    await verifyHoldoutFiles({ holdoutPath, manifestPath });
    return false;
  } catch (error) {
    return error instanceof HoldoutValidationError && error.code === expectedCode;
  }
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function compareCodePoints(left: string, right: string): number {
  const leftCodePoints = Array.from(left, (character) => character.codePointAt(0) ?? 0);
  const rightCodePoints = Array.from(right, (character) => character.codePointAt(0) ?? 0);
  const length = Math.min(leftCodePoints.length, rightCodePoints.length);

  for (let index = 0; index < length; index += 1) {
    const leftCodePoint = leftCodePoints[index] ?? 0;
    const rightCodePoint = rightCodePoints[index] ?? 0;
    if (leftCodePoint !== rightCodePoint) {
      return leftCodePoint < rightCodePoint ? -1 : 1;
    }
  }

  if (leftCodePoints.length === rightCodePoints.length) {
    return 0;
  }
  return leftCodePoints.length < rightCodePoints.length ? -1 : 1;
}
