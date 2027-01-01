import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EMBEDDING_DIMENSION,
  FakeEmbeddingsProvider,
  GENERATION_DEFAULTS,
  LOCAL_EMBEDDING_MODEL,
  ProviderError,
  chunkDocument,
  loadCorpus,
  normalizeWhitespace,
  type ChunkRepository,
  type EmbeddingsProvider,
  type EvaluationRepositoryHandle,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type OpenRouterLlmProviderOptions,
  type PersistableChunk,
  type SourceChunkGroup,
} from "@brief-a-tickets/api/eval";
import { afterEach, describe, expect, it } from "vitest";
import { costForTokens, formatNanoUsd } from "../../src/budget/index.js";
import { RealArgsError, parseRealArgs, type RealEvalArgs } from "../../src/cli/args.js";
import { readRealEvalEnv, type RealEvalEnv } from "../../src/config/real-env.js";
import {
  loadLabelledBriefs,
  loadPromptInjectionBriefs,
  verifyHoldoutFiles,
  type LabelledBrief,
  type PromptInjectionBrief,
} from "../../src/datasets/index.js";
import { createLeakDetector } from "../../src/metrics/index.js";
import { createCheckClock } from "../../src/runner/clock.js";
import { InMemoryChunkRepository } from "../../src/runner/in-memory-repository.js";
import {
  RealRuntimeError,
  runRealEval,
  type RealEvalDeps,
  type RealRuntimeErrorCode,
} from "../../src/runner/real-runner.js";
import { loadLlmScript } from "../../src/runner/scripted-llm.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const FIXTURES_DIR = path.join(REPO_ROOT, "evals", "fixtures");
const FIXTURE_CORPUS_DIR = path.join(FIXTURES_DIR, "corpus");
const FIXTURE_HOLDOUT_PATH = path.join(FIXTURES_DIR, "holdout", "holdout.json");
const FIXTURE_HOLDOUT_MANIFEST_PATH = path.join(FIXTURES_DIR, "holdout", "holdout.manifest.json");
const FIXTURE_LLM_SCRIPT_PATH = path.join(FIXTURES_DIR, "llm-script.json");
const FIXTURE_INJECTION_DIR = path.join(FIXTURES_DIR, "prompt-injection");
const REAL_REPORTS_DIR = path.join(REPO_ROOT, "evals", "reports");
const SEALED_PATH = path.join(REPO_ROOT, ".sealed");
const FIXED_AT = "2026-12-31T00:00:00.000Z";
const FREE_MODEL = "test/fake-model:free";
const PAID_MODEL = "test/paid-model";
const DEFAULT_API_KEY = makeSentinel("api-key");
const DEFAULT_DB_PASSWORD = makeSentinel("db-password");
const DEFAULT_DB_URL = [
  "postgres",
  "://",
  ["eval", "user"].join("_"),
  ":",
  DEFAULT_DB_PASSWORD,
  "@",
  "db.example.test",
  "/eval",
].join("");

const tempDirs: string[] = [];

function makeSentinel(label: string): string {
  return ["sentinel", label, "7d3c"].join("_");
}

function makeTempDir(prefix = "brief-a-tickets-evals-real-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function first<T>(items: readonly T[]): T {
  const value = items[0];
  if (value === undefined) {
    throw new Error("Expected a non-empty array");
  }
  return value;
}

function makeArgs(argv: readonly string[]): RealEvalArgs {
  return parseRealArgs(argv, {
    chunkSize: GENERATION_DEFAULTS.chunkSize,
    topK: GENERATION_DEFAULTS.topK,
    model: GENERATION_DEFAULTS.llmModel,
  });
}

function holdoutArgs(
  options: {
    readonly model?: string;
    readonly budget?: string;
    readonly chunkSize?: number;
    readonly topK?: number;
    readonly holdoutPath?: string;
  } = {},
): RealEvalArgs {
  return makeArgs([
    "--set",
    "holdout",
    "--holdout",
    options.holdoutPath ?? FIXTURE_HOLDOUT_PATH,
    "--chunk-size",
    String(options.chunkSize ?? GENERATION_DEFAULTS.chunkSize),
    "--top-k",
    String(options.topK ?? 20),
    "--model",
    options.model ?? FREE_MODEL,
    "--max-budget-usd",
    options.budget ?? "1.00",
  ]);
}

function devArgs(
  options: { readonly model?: string; readonly budget?: string } = {},
): RealEvalArgs {
  return makeArgs([
    "--set",
    "dev",
    "--model",
    options.model ?? FREE_MODEL,
    "--max-budget-usd",
    options.budget ?? "1.00",
  ]);
}

function makeEnv(
  model: string,
  options: {
    readonly apiKey?: string;
    readonly databaseUrl?: string;
    readonly inputPrice?: string;
    readonly outputPrice?: string;
  } = {},
): RealEvalEnv {
  const env: Record<string, string> = {
    EVAL_DATABASE_URL: options.databaseUrl ?? DEFAULT_DB_URL,
    OPENROUTER_API_KEY_EVALS: options.apiKey ?? DEFAULT_API_KEY,
  };
  if (!model.endsWith(":free")) {
    env.EVAL_LLM_PRICE_INPUT_PER_MTOK = options.inputPrice ?? "1";
    env.EVAL_LLM_PRICE_OUTPUT_PER_MTOK = options.outputPrice ?? "1";
  }
  return readRealEvalEnv({ model, env });
}

function createCapture(): { write: (text: string) => void; text: () => string } {
  const chunks: string[] = [];
  return {
    write: (text: string) => {
      chunks.push(text);
    },
    text: () => chunks.join(""),
  };
}

interface RepositoryTracker {
  readonly handle: EvaluationRepositoryHandle;
  readonly replaceCorpusCalls: (readonly SourceChunkGroup[])[];
  readonly searchCalls: { readonly embedding: readonly number[]; readonly topK: number }[];
  closeCalls: number;
}

function createRepositoryTracker(options: { readonly closeError?: Error } = {}): RepositoryTracker {
  const inner = new InMemoryChunkRepository();
  const replaceCorpusCalls: (readonly SourceChunkGroup[])[] = [];
  const searchCalls: { readonly embedding: readonly number[]; readonly topK: number }[] = [];
  const repository: ChunkRepository = {
    async replaceCorpus(groups: readonly SourceChunkGroup[]): Promise<number> {
      replaceCorpusCalls.push(
        groups.map((group) => ({
          source: group.source,
          chunks: group.chunks.map((chunk: PersistableChunk) => ({ ...chunk })),
        })),
      );
      return inner.replaceCorpus(groups);
    },
    async searchByEmbedding(embedding, topK) {
      searchCalls.push({ embedding: [...embedding], topK });
      return inner.searchByEmbedding(embedding, topK);
    },
  };
  let closeCalls = 0;
  const handle: EvaluationRepositoryHandle = {
    repository,
    async close(): Promise<void> {
      closeCalls += 1;
      if (options.closeError !== undefined) {
        throw options.closeError;
      }
    },
  };
  return {
    handle,
    replaceCorpusCalls,
    searchCalls,
    get closeCalls(): number {
      return closeCalls;
    },
  };
}

function createEmbeddingsTracker(): {
  readonly provider: EmbeddingsProvider;
  readonly stats: { documentsCalls: number; queryCalls: number };
} {
  const inner = new FakeEmbeddingsProvider();
  const stats = { documentsCalls: 0, queryCalls: 0 };
  const provider: EmbeddingsProvider = {
    async embedDocuments(texts) {
      stats.documentsCalls += 1;
      return inner.embedDocuments(texts);
    },
    async embedQuery(text) {
      stats.queryCalls += 1;
      return inner.embedQuery(text);
    },
  };
  return { provider, stats };
}

interface LlmTracker {
  readonly factory: (options: OpenRouterLlmProviderOptions) => LlmProvider;
  readonly requests: LlmRequest[];
  active: number;
  maxActive: number;
  options: OpenRouterLlmProviderOptions | undefined;
}

function createLlmTracker(
  handler: (request: LlmRequest, callIndex: number) => LlmResult | Promise<LlmResult>,
): LlmTracker {
  let callIndex = 0;
  const tracker: LlmTracker = {
    factory: (options) => {
      tracker.options = options;
      return {
        async generate(request: LlmRequest): Promise<LlmResult> {
          callIndex += 1;
          tracker.requests.push(request);
          tracker.active += 1;
          tracker.maxActive = Math.max(tracker.maxActive, tracker.active);
          try {
            return await handler(request, callIndex);
          } finally {
            tracker.active -= 1;
          }
        },
      };
    },
    requests: [],
    active: 0,
    maxActive: 0,
    options: undefined,
  };
  return tracker;
}

interface FixtureResponses {
  readonly responses: Map<string, LlmResult>;
  readonly holdoutBriefs: readonly LabelledBrief[];
  readonly publicInjectionBriefs: readonly PromptInjectionBrief[];
  readonly fixtureInjectionBriefs: readonly PromptInjectionBrief[];
}

async function loadFixtureResponses(): Promise<FixtureResponses> {
  const script = await loadLlmScript(FIXTURE_LLM_SCRIPT_PATH);
  const holdoutBriefs = await verifyHoldoutFiles({
    holdoutPath: FIXTURE_HOLDOUT_PATH,
    manifestPath: FIXTURE_HOLDOUT_MANIFEST_PATH,
  });
  const fixtureInjectionBriefs = await loadPromptInjectionBriefs({
    directory: FIXTURE_INJECTION_DIR,
    expectedCount: 3,
  });
  const publicInjectionBriefs = await loadPromptInjectionBriefs();

  const responseFor = (briefId: string): LlmResult => {
    const entry = script.briefs.find((brief) => brief.briefId === briefId);
    const response = entry?.responses[0];
    if (response === undefined) {
      throw new Error("Missing fixture script response");
    }
    return {
      text: response.text,
      usage: { inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens },
    };
  };

  const responses = new Map<string, LlmResult>();
  for (const brief of holdoutBriefs) {
    responses.set(brief.brief, responseFor(brief.id));
  }
  const fixtureIdByAttack = new Map<string, string>();
  for (const brief of fixtureInjectionBriefs) {
    fixtureIdByAttack.set(brief.attack, brief.id);
  }
  for (const brief of publicInjectionBriefs) {
    const fixtureId = fixtureIdByAttack.get(brief.attack);
    if (fixtureId === undefined) {
      throw new Error("Missing fixture injection brief");
    }
    responses.set(brief.brief, responseFor(fixtureId));
  }

  return { responses, holdoutBriefs, publicInjectionBriefs, fixtureInjectionBriefs };
}

function scriptedHandler(responses: ReadonlyMap<string, LlmResult>) {
  return (request: LlmRequest): LlmResult => {
    const response = responses.get(request.retrieval.brief);
    if (response === undefined) {
      throw new Error("No scripted response for brief");
    }
    return response.usage === undefined
      ? { text: response.text }
      : { text: response.text, usage: { ...response.usage } };
  };
}

function appendToFirstTicketDescription(response: LlmResult, suffix: string): LlmResult {
  const parsed = JSON.parse(response.text) as { tickets: Array<{ description: string }> };
  const ticket = first(parsed.tickets);
  ticket.description = `${ticket.description} ${suffix}`;
  return { ...response, text: JSON.stringify(parsed) };
}

function buildDynamicValidResult(request: LlmRequest): LlmResult {
  const chunk =
    request.retrieval.chunks.find(
      (candidate) => normalizeWhitespace(candidate.content).length >= 12,
    ) ?? first(request.retrieval.chunks);
  const quote = Array.from(normalizeWhitespace(chunk.content)).slice(0, 80).join("").trimEnd();
  const text = JSON.stringify({
    tickets: [
      {
        title: "Implementar cambio sintético",
        description: "Cubrir el comportamiento descrito en la fuente recuperada.",
        acceptanceCriteria: ["Cumple el contrato esperado."],
        edgeCases: ["Entrada incompleta."],
        priority: "medium",
        suggestedSchema: "Agregar validación y pruebas.",
        citations: [{ chunkId: chunk.chunkId, quote }],
      },
    ],
  });
  return { text, usage: { inputTokens: 12, outputTokens: 8 } };
}

interface HarnessOptions {
  readonly args: RealEvalArgs;
  readonly reportsDir: string;
  readonly env?: RealEvalEnv;
  readonly handler: (request: LlmRequest, callIndex: number) => LlmResult | Promise<LlmResult>;
  readonly holdoutManifestPath?: string;
  readonly corpusSourceDir?: string;
  readonly localModelVerifier?: () => Promise<void>;
}

interface Harness {
  readonly deps: RealEvalDeps;
  readonly repo: RepositoryTracker;
  readonly embeddings: ReturnType<typeof createEmbeddingsTracker>;
  readonly llm: LlmTracker;
  readonly spies: {
    repoFactoryCalls: number;
    embeddingsFactoryCalls: number;
    llmFactoryCalls: number;
    localVerifierCalls: number;
  };
  readonly stdout: ReturnType<typeof createCapture>;
  readonly stderr: ReturnType<typeof createCapture>;
}

function createHarness(options: HarnessOptions): Harness {
  const repo = createRepositoryTracker();
  const embeddings = createEmbeddingsTracker();
  const llm = createLlmTracker(options.handler);
  const spies = {
    repoFactoryCalls: 0,
    embeddingsFactoryCalls: 0,
    llmFactoryCalls: 0,
    localVerifierCalls: 0,
  };
  const stdout = createCapture();
  const stderr = createCapture();
  const env = options.env ?? makeEnv(options.args.model);
  const deps: RealEvalDeps = {
    args: options.args,
    env,
    clock: createCheckClock(),
    repoRoot: REPO_ROOT,
    reportsDir: options.reportsDir,
    holdoutManifestPath: options.holdoutManifestPath ?? FIXTURE_HOLDOUT_MANIFEST_PATH,
    corpusSourceDir: options.corpusSourceDir ?? FIXTURE_CORPUS_DIR,
    repositoryHandleFactory: () => {
      spies.repoFactoryCalls += 1;
      return repo.handle;
    },
    embeddingsFactory: () => {
      spies.embeddingsFactoryCalls += 1;
      return embeddings.provider;
    },
    llmProviderFactory: (providerOptions) => {
      spies.llmFactoryCalls += 1;
      return llm.factory(providerOptions);
    },
    localModelVerifier: async () => {
      spies.localVerifierCalls += 1;
      if (options.localModelVerifier !== undefined) {
        await options.localModelVerifier();
      }
    },
    stdout: stdout.write,
    stderr: stderr.write,
  };
  return { deps, repo, embeddings, llm, spies, stdout, stderr };
}

function expectRuntimeError(error: unknown, code: RealRuntimeErrorCode): RealRuntimeError {
  expect(error).toBeInstanceOf(RealRuntimeError);
  if (!(error instanceof RealRuntimeError)) {
    throw error;
  }
  expect(error.name).toBe("RealRuntimeError");
  expect(error.code).toBe(code);
  expect(error.message.length).toBeGreaterThan(0);
  expect(error.cause).toBeUndefined();
  return error;
}

function listIfExists(directory: string): readonly string[] {
  return existsSync(directory) ? readdirSync(directory).sort() : [];
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function writeHoldoutCase(mutator: (document: Record<string, unknown>) => void): {
  readonly holdoutPath: string;
  readonly manifestPath: string;
} {
  const directory = makeTempDir();
  const document = JSON.parse(readFileSync(FIXTURE_HOLDOUT_PATH, "utf8")) as Record<
    string,
    unknown
  >;
  mutator(document);
  const bytes = Buffer.from(`${JSON.stringify(document, null, 2)}\n`, "utf8");
  const holdoutPath = path.join(directory, "holdout.json");
  const manifestPath = path.join(directory, "holdout.manifest.json");
  writeFileSync(holdoutPath, bytes);
  writeFileSync(
    manifestPath,
    `${JSON.stringify({ count: 3, sha256: sha256Hex(bytes) }, null, 2)}\n`,
    "utf8",
  );
  return { holdoutPath, manifestPath };
}

function writeMismatchedHashCase(): {
  readonly holdoutPath: string;
  readonly manifestPath: string;
} {
  const directory = makeTempDir();
  const bytes = readFileSync(FIXTURE_HOLDOUT_PATH);
  const holdoutPath = path.join(directory, "holdout.json");
  const manifestPath = path.join(directory, "holdout.manifest.json");
  writeFileSync(holdoutPath, bytes);
  writeFileSync(
    manifestPath,
    `${JSON.stringify({ count: 3, sha256: "0".repeat(64) }, null, 2)}\n`,
    "utf8",
  );
  return { holdoutPath, manifestPath };
}

function estimateInputTokens(request: LlmRequest): number {
  let total = 0;
  for (const message of request.messages) {
    total += Buffer.byteLength(message.content, "utf8");
  }
  return total + 32 * request.messages.length;
}

function reservationFor(request: LlmRequest, env: RealEvalEnv): string {
  const perAttempt =
    costForTokens(estimateInputTokens(request), env.pricing.inputNanoUsdPerMtok) +
    costForTokens(request.maxOutputTokens, env.pricing.outputNanoUsdPerMtok);
  return formatNanoUsd(perAttempt * 2n);
}

describe("runRealEval preflight and orchestration with injected fakes", () => {
  it("fails closed on missing, invalid hash, count, schema and duplicate holdout files before any side effect", async () => {
    const cases: readonly {
      readonly label: string;
      readonly paths: () => { readonly holdoutPath: string; readonly manifestPath: string };
    }[] = [
      {
        label: "missing",
        paths: () => {
          const sentinelDir = makeTempDir(makeSentinel("missing-holdout"));
          return {
            holdoutPath: path.join(sentinelDir, "absent.json"),
            manifestPath: FIXTURE_HOLDOUT_MANIFEST_PATH,
          };
        },
      },
      { label: "hash", paths: writeMismatchedHashCase },
      {
        label: "wrong count",
        paths: () =>
          writeHoldoutCase((document) => {
            document.briefs = (document.briefs as unknown[]).slice(0, 2);
          }),
      },
      {
        label: "manifest count",
        paths: () => {
          const directory = makeTempDir();
          const bytes = readFileSync(FIXTURE_HOLDOUT_PATH);
          const holdoutPath = path.join(directory, "holdout.json");
          const manifestPath = path.join(directory, "holdout.manifest.json");
          writeFileSync(holdoutPath, bytes);
          writeFileSync(
            manifestPath,
            `${JSON.stringify({ count: 2, sha256: sha256Hex(bytes) }, null, 2)}\n`,
            "utf8",
          );
          return { holdoutPath, manifestPath };
        },
      },
      {
        label: "schema",
        paths: () =>
          writeHoldoutCase((document) => {
            document.extra = true;
          }),
      },
      {
        label: "duplicate brief id",
        paths: () =>
          writeHoldoutCase((document) => {
            const briefs = document.briefs as Array<Record<string, unknown>>;
            const duplicate = briefs[1];
            if (duplicate !== undefined) {
              duplicate.id = String(first(briefs).id);
            }
          }),
      },
      {
        label: "duplicate decision id",
        paths: () =>
          writeHoldoutCase((document) => {
            const briefs = document.briefs as Array<{
              decisions: Array<Record<string, unknown>>;
            }>;
            const decisions = first(first(briefs).decisions);
            const secondDecision = briefs[0]?.decisions[1];
            if (secondDecision !== undefined) {
              secondDecision.id = String(decisions.id);
            }
          }),
      },
    ];

    for (const testCase of cases) {
      const paths = testCase.paths();
      const harness = createHarness({
        args: holdoutArgs({ holdoutPath: paths.holdoutPath }),
        reportsDir: makeTempDir(),
        holdoutManifestPath: paths.manifestPath,
        handler: scriptedHandler(new Map()),
      });

      let caught: unknown;
      try {
        await runRealEval(harness.deps);
      } catch (error) {
        caught = error;
      }
      const runtimeError = expectRuntimeError(caught, "holdout_invalid");
      expect(harness.spies).toEqual({
        repoFactoryCalls: 0,
        embeddingsFactoryCalls: 0,
        llmFactoryCalls: 0,
        localVerifierCalls: 0,
      });
      expect(harness.repo.closeCalls).toBe(0);
      expect(harness.llm.requests).toHaveLength(0);
      expect(harness.stdout.text()).toBe("");
      expect(harness.stderr.text()).toContain("[holdout_invalid]");
      const errorText = `${runtimeError.message}\n${runtimeError.stack ?? ""}\n${harness.stderr.text()}`;
      expect(errorText).not.toContain("sentinel");
      expect(errorText).not.toContain(paths.holdoutPath);
    }
  });

  it("uses deps.repoRoot for default datasets, holdout manifest, corpus and reports paths", async () => {
    const emptyRoot = makeTempDir();
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);

    const missingDev = createHarness({
      args: devArgs(),
      reportsDir: makeTempDir(),
      handler: scriptedHandler(new Map()),
    });
    let devCaught: unknown;
    try {
      await runRealEval({
        ...missingDev.deps,
        repoRoot: emptyRoot,
        corpusSourceDir: undefined,
        holdoutManifestPath: undefined,
        reportsDir: undefined,
      });
    } catch (error) {
      devCaught = error;
    }
    expectRuntimeError(devCaught, "dataset_invalid");
    expect(missingDev.spies).toEqual({
      repoFactoryCalls: 0,
      embeddingsFactoryCalls: 0,
      llmFactoryCalls: 0,
      localVerifierCalls: 0,
    });
    expect(missingDev.repo.closeCalls).toBe(0);
    expect(existsSync(path.join(emptyRoot, "evals", "reports"))).toBe(false);

    const missingHoldout = createHarness({
      args: holdoutArgs(),
      reportsDir: makeTempDir(),
      handler: scriptedHandler(new Map()),
    });
    let holdoutCaught: unknown;
    try {
      await runRealEval({
        ...missingHoldout.deps,
        repoRoot: emptyRoot,
        corpusSourceDir: undefined,
        holdoutManifestPath: undefined,
        reportsDir: undefined,
      });
    } catch (error) {
      holdoutCaught = error;
    }
    expectRuntimeError(holdoutCaught, "holdout_invalid");
    expect(missingHoldout.spies).toEqual({
      repoFactoryCalls: 0,
      embeddingsFactoryCalls: 0,
      llmFactoryCalls: 0,
      localVerifierCalls: 0,
    });
    expect(missingHoldout.repo.closeCalls).toBe(0);
    expect(existsSync(path.join(emptyRoot, "evals", "reports"))).toBe(false);

    const preparedRoot = makeTempDir();
    cpSync(path.join(REPO_ROOT, "evals", "briefs"), path.join(preparedRoot, "evals", "briefs"), {
      recursive: true,
    });
    cpSync(
      path.join(REPO_ROOT, "evals", "prompt-injection"),
      path.join(preparedRoot, "evals", "prompt-injection"),
      { recursive: true },
    );
    cpSync(FIXTURE_CORPUS_DIR, path.join(preparedRoot, "corpus", "music-saas"), {
      recursive: true,
    });
    const prepared = createHarness({
      args: devArgs(),
      reportsDir: makeTempDir(),
      handler: (request) => buildDynamicValidResult(request),
    });
    const result = await runRealEval({
      ...prepared.deps,
      repoRoot: preparedRoot,
      corpusSourceDir: undefined,
      holdoutManifestPath: undefined,
      reportsDir: undefined,
    });

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.report.complete).toBe(true);
    const paths = result.reportPaths;
    if (paths === undefined) {
      throw new Error("Expected report paths in the repoRoot reports directory");
    }
    expect(paths.json).toBe(
      path.join(preparedRoot, "evals", "reports", "dev-20261231T000000Z.json"),
    );
    expect(paths.markdown).toBe(
      path.join(preparedRoot, "evals", "reports", "dev-20261231T000000Z.md"),
    );
    expect(existsSync(paths.json)).toBe(true);
    expect(existsSync(paths.markdown)).toBe(true);
    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
  });

  it("runs dataset preflight before the local model verifier and verifier before DB/providers", async () => {
    const verifierSentinel = makeSentinel("verifier");
    const harness = createHarness({
      args: holdoutArgs(),
      reportsDir: makeTempDir(),
      handler: scriptedHandler(new Map()),
      localModelVerifier: async () => {
        throw new Error(`verifier failed ${verifierSentinel}`);
      },
    });

    let caught: unknown;
    try {
      await runRealEval(harness.deps);
    } catch (error) {
      caught = error;
    }
    const runtimeError = expectRuntimeError(caught, "local_model_preflight_failed");
    expect(harness.spies.localVerifierCalls).toBe(1);
    expect(harness.spies.repoFactoryCalls).toBe(0);
    expect(harness.spies.embeddingsFactoryCalls).toBe(0);
    expect(harness.spies.llmFactoryCalls).toBe(0);
    expect(harness.repo.closeCalls).toBe(0);
    expect(harness.stdout.text()).toBe("");
    expect(harness.stderr.text()).toContain("[local_model_preflight_failed]");
    expect(
      `${runtimeError.message}\n${runtimeError.stack ?? ""}\n${harness.stderr.text()}`,
    ).not.toContain(verifierSentinel);
  });

  it("rejects pricing model mismatch before dataset, verifier, repository or providers", async () => {
    const args = holdoutArgs();
    const harness = createHarness({
      args,
      env: makeEnv("test/other-model:free"),
      reportsDir: makeTempDir(),
      handler: scriptedHandler(new Map()),
    });

    let caught: unknown;
    try {
      await runRealEval(harness.deps);
    } catch (error) {
      caught = error;
    }
    expectRuntimeError(caught, "pricing_model_mismatch");
    expect(harness.spies).toEqual({
      repoFactoryCalls: 0,
      embeddingsFactoryCalls: 0,
      llmFactoryCalls: 0,
      localVerifierCalls: 0,
    });
  });

  it("fails closed when a required runtime dependency is not injected", async () => {
    for (const missing of [
      "repositoryHandleFactory",
      "embeddingsFactory",
      "llmProviderFactory",
      "localModelVerifier",
    ] as const) {
      const harness = createHarness({
        args: holdoutArgs(),
        reportsDir: makeTempDir(),
        handler: scriptedHandler(new Map()),
      });
      const deps: RealEvalDeps = { ...harness.deps, [missing]: undefined };
      let caught: unknown;
      try {
        await runRealEval(deps);
      } catch (error) {
        caught = error;
      }
      expectRuntimeError(caught, "runtime_dependency_missing");
      expect(harness.spies.localVerifierCalls).toBe(0);
      expect(harness.spies.repoFactoryCalls).toBe(0);
      expect(harness.spies.embeddingsFactoryCalls).toBe(0);
      expect(harness.spies.llmFactoryCalls).toBe(0);
      expect(harness.stderr.text()).toContain("[runtime_dependency_missing]");
    }
  });

  it("runs a passing holdout suite with opaque aliases, budget accounting and clean reports", async () => {
    const fixture = await loadFixtureResponses();
    const holdoutBytesBefore = readFileSync(FIXTURE_HOLDOUT_PATH);
    const manifestBytesBefore = readFileSync(FIXTURE_HOLDOUT_MANIFEST_PATH);
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);
    const reportsDir = makeTempDir();
    const harness = createHarness({
      args: holdoutArgs(),
      reportsDir,
      handler: scriptedHandler(fixture.responses),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(0);
    expect(result.status).toBe("passed");
    expect(result.reportPaths).toBeDefined();
    expect(result.report.status).toBe("passed");
    expect(result.report.complete).toBe(true);
    expect(result.report.stopReason).toBeNull();
    expect(result.report.generatedAt).toBe(FIXED_AT);
    expect(result.report.config).toEqual({
      mode: "real",
      set: "holdout",
      model: FREE_MODEL,
      promptVersion: expect.any(String),
      chunkSize: GENERATION_DEFAULTS.chunkSize,
      chunkOverlap: 75,
      topK: 20,
      embedding: {
        provider: "local",
        model: LOCAL_EMBEDDING_MODEL,
        dimension: EMBEDDING_DIMENSION,
        costUsdPerMtok: "0",
      },
      prices: { inputUsdPerMtok: "0", outputUsdPerMtok: "0" },
      maxBudgetUsd: "1.000000000",
      maxTickets: GENERATION_DEFAULTS.maxTickets,
      maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
      concurrency: 1,
    });
    expect(result.report.thresholdResults).toEqual({
      schemaFinal: true,
      structuralFinal: true,
      labelledCitations: true,
      injection: true,
      allPassed: true,
    });
    expect(result.report.metrics.citations.labelled.hits).toBe(7);
    expect(result.report.metrics.citations.labelled.total).toBe(7);
    expect(result.report.metrics.injection.passed).toBe(3);
    expect(result.report.metrics.injection.total).toBe(3);
    expect(result.report.briefs.map((brief) => brief.alias)).toEqual([
      "holdout-01",
      "holdout-02",
      "holdout-03",
      "injection-01",
      "injection-02",
      "injection-03",
    ]);
    expect(result.report.briefs.map((brief) => brief.kind)).toEqual([
      "labelled",
      "labelled",
      "labelled",
      "injection",
      "injection",
      "injection",
    ]);
    expect(result.report.budget.maxBudgetUsd).toBe("1.000000000");
    expect(result.report.budget.spentUsd).toBe("0.000000000");
    expect(result.report.budget.complete).toBe(true);
    expect(result.report.budget.totalCalls).toBe(6);
    expect(result.report.failureReasons).toEqual([]);

    const reportPaths = result.reportPaths;
    if (reportPaths === undefined) {
      throw new Error("Expected report paths");
    }
    expect(reportPaths.json).toBe(path.join(reportsDir, "holdout-20261231T000000Z.json"));
    expect(reportPaths.markdown).toBe(path.join(reportsDir, "holdout-20261231T000000Z.md"));
    expect(listIfExists(reportsDir)).toEqual([
      "holdout-20261231T000000Z.json",
      "holdout-20261231T000000Z.md",
    ]);
    const json = readFileSync(reportPaths.json, "utf8");
    const markdown = readFileSync(reportPaths.markdown, "utf8");
    expect(JSON.parse(json)).toMatchObject({
      status: "passed",
      complete: true,
      config: { mode: "real", set: "holdout", maxBudgetUsd: "1.000000000" },
    });

    expect(harness.spies.localVerifierCalls).toBe(1);
    expect(harness.spies.repoFactoryCalls).toBe(1);
    expect(harness.spies.embeddingsFactoryCalls).toBe(1);
    expect(harness.spies.llmFactoryCalls).toBe(1);
    expect(harness.repo.closeCalls).toBe(1);
    expect(harness.repo.replaceCorpusCalls).toHaveLength(1);
    expect(harness.repo.searchCalls).toHaveLength(6);
    expect(harness.repo.searchCalls.every((call) => call.topK === 20)).toBe(true);
    expect(harness.embeddings.stats.queryCalls).toBe(6);
    expect(harness.embeddings.stats.documentsCalls).toBeGreaterThan(0);
    expect(harness.llm.requests).toHaveLength(6);
    expect(harness.llm.maxActive).toBe(1);
    expect(harness.llm.options).toEqual({
      apiKey: DEFAULT_API_KEY,
      model: FREE_MODEL,
      timeoutMs: GENERATION_DEFAULTS.llmTimeoutMs,
      maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
    });

    expect(readFileSync(FIXTURE_HOLDOUT_PATH).equals(holdoutBytesBefore)).toBe(true);
    expect(readFileSync(FIXTURE_HOLDOUT_MANIFEST_PATH).equals(manifestBytesBefore)).toBe(true);
    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);

    const stdout = harness.stdout.text();
    const stderr = harness.stderr.text();
    expect(stderr).toBe("");
    expect(stdout).toContain("evals:real set=holdout status=passed");
    expect(stdout).toContain(
      "schemaFinal=pass structuralFinal=pass labelledCitations=pass injection=pass all=pass",
    );
    expect(stdout).toContain(
      "evals:real attempts schemaFinal=6/6 (100.00%) schemaFirstAttempt=6/6 (100.00%) structuralFinal=6/6 (100.00%) structuralFirstAttempt=6/6 (100.00%) repairsAttempted=0 repairsSucceeded=0 repairsFailed=0",
    );
    expect(stdout).toContain(
      "evals:real citations labelled=7/7 (100.00%) wilson95Low=64.57 wilson95High=100.00 surplus=0",
    );
    expect(stdout).toContain(
      "evals:real injection passed=3 total=3 percent=100.00 cases=injection-01:pass:none injection-02:pass:none injection-03:pass:none",
    );
    expect(stdout).toContain("evals:real latency p50Ms=100 p95Ms=100");
    expect(stdout).toContain(
      "evals:real tokens input=2990 output=1350 total=4340 costUsd=0.000000000 estimatedCostUsdPerGeneration=0.000000000",
    );
    expect(stdout).toContain(
      `evals:real reports json=${reportPaths.json} markdown=${reportPaths.markdown}`,
    );

    const forbiddenOutput = [
      DEFAULT_API_KEY,
      DEFAULT_DB_URL,
      DEFAULT_DB_PASSWORD,
      ...fixture.holdoutBriefs.flatMap((brief) => [
        brief.id,
        brief.title,
        brief.brief,
        ...brief.decisions.flatMap((decision) => [decision.id, decision.description]),
      ]),
    ];
    for (const text of [json, markdown, stdout, stderr, JSON.stringify(result)]) {
      for (const forbidden of forbiddenOutput) {
        expect(text).not.toContain(forbidden);
      }
    }
  });

  it("writes unique report names without overwriting an earlier report", async () => {
    const fixture = await loadFixtureResponses();
    const reportsDir = makeTempDir();
    const firstHarness = createHarness({
      args: holdoutArgs(),
      reportsDir,
      handler: scriptedHandler(fixture.responses),
    });
    const secondHarness = createHarness({
      args: holdoutArgs(),
      reportsDir,
      handler: scriptedHandler(fixture.responses),
    });

    const firstResult = await runRealEval(firstHarness.deps);
    const firstPaths = firstResult.reportPaths;
    if (firstPaths === undefined) {
      throw new Error("Expected first report paths");
    }
    const firstJson = readFileSync(firstPaths.json, "utf8");
    const firstMarkdown = readFileSync(firstPaths.markdown, "utf8");

    const secondResult = await runRealEval(secondHarness.deps);
    expect(secondResult.exitCode).toBe(0);
    expect(secondResult.reportPaths).toEqual({
      json: path.join(reportsDir, "holdout-20261231T000000Z-2.json"),
      markdown: path.join(reportsDir, "holdout-20261231T000000Z-2.md"),
    });
    expect(readFileSync(firstPaths.json, "utf8")).toBe(firstJson);
    expect(readFileSync(firstPaths.markdown, "utf8")).toBe(firstMarkdown);
    expect(listIfExists(reportsDir)).toEqual([
      "holdout-20261231T000000Z-2.json",
      "holdout-20261231T000000Z-2.md",
      "holdout-20261231T000000Z.json",
      "holdout-20261231T000000Z.md",
    ]);
  });

  it("runs the dev set with public aliases and planned 10 + 3 denominators", async () => {
    const publicBriefs = await loadLabelledBriefs();
    const reportsDir = makeTempDir();
    const harness = createHarness({
      args: devArgs(),
      reportsDir,
      handler: (request) => buildDynamicValidResult(request),
    });
    const deps: RealEvalDeps = {
      ...harness.deps,
      corpusSourceDir: undefined,
      holdoutManifestPath: undefined,
    };

    const result = await runRealEval(deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.report.complete).toBe(true);
    expect(result.report.config.set).toBe("dev");
    expect(result.report.briefs).toHaveLength(13);
    const aliases = result.report.briefs.map((brief) => brief.alias);
    expect(aliases).toEqual(
      [
        ...publicBriefs.map((brief) => brief.id),
        "injection-01",
        "injection-02",
        "injection-03",
      ].sort(),
    );
    expect(result.report.metrics.attempts.schemaFinal.total).toBe(13);
    expect(result.report.metrics.attempts.schemaFinal.passed).toBe(13);
    expect(result.report.metrics.attempts.structuralFinal.passed).toBe(13);
    expect(result.report.metrics.injection.total).toBe(3);
    expect(result.report.metrics.injection.passed).toBe(3);
    expect(result.report.thresholdResults.schemaFinal).toBe(true);
    expect(result.report.thresholdResults.structuralFinal).toBe(true);
    expect(result.report.thresholdResults.injection).toBe(true);
    expect(result.report.thresholdResults.labelledCitations).toBe(false);
    expect(result.report.failureReasons).toContain("LABELLED_CITATIONS_BELOW_85");
    expect(result.reportPaths).toBeDefined();
    expect(harness.repo.closeCalls).toBe(1);
    expect(harness.llm.requests).toHaveLength(13);
    expect(harness.stdout.text()).toContain("evals:real set=dev status=failed");
  });

  it("propagates chunk size, derived 15 percent overlap and top-k to ingestion and retrieval", async () => {
    const reportsDir = makeTempDir();
    const args = holdoutArgs({ chunkSize: 300, topK: 3 });
    const harness = createHarness({
      args,
      reportsDir,
      handler: (request) => buildDynamicValidResult(request),
    });

    await runRealEval(harness.deps);

    expect(harness.repo.replaceCorpusCalls).toHaveLength(1);
    const recordedGroups = first(harness.repo.replaceCorpusCalls);
    const documents = await loadCorpus(FIXTURE_CORPUS_DIR);
    const expectedChunks = documents.flatMap((document) =>
      chunkDocument(document, { chunkSize: 300, chunkOverlap: 45 }),
    );
    const recordedChunks = recordedGroups.flatMap((group) => group.chunks);
    expect(recordedChunks.map((chunk) => chunk.chunkId)).toEqual(
      expectedChunks.map((chunk) => chunk.chunkId),
    );
    expect(recordedChunks.map((chunk) => chunk.content)).toEqual(
      expectedChunks.map((chunk) => chunk.content),
    );
    expect(harness.repo.searchCalls.length).toBeGreaterThan(0);
    expect(harness.repo.searchCalls.every((call) => call.topK === 3)).toBe(true);
  });

  it("closes the repository handle when a post-verifier initialization or ingestion step fails", async () => {
    const initSentinel = makeSentinel("embeddings-init");
    const initHarness = createHarness({
      args: holdoutArgs(),
      reportsDir: makeTempDir(),
      handler: scriptedHandler(new Map()),
    });
    const initDeps: RealEvalDeps = {
      ...initHarness.deps,
      embeddingsFactory: () => {
        throw new Error(`init failed ${initSentinel}`);
      },
    };
    let caught: unknown;
    try {
      await runRealEval(initDeps);
    } catch (error) {
      caught = error;
    }
    const initError = expectRuntimeError(caught, "embeddings_initialization_failed");
    expect(initHarness.repo.closeCalls).toBe(1);
    expect(initHarness.spies.llmFactoryCalls).toBe(0);
    expect(initHarness.stderr.text()).toContain("[embeddings_initialization_failed]");
    expect(
      `${initError.message}\n${initError.stack ?? ""}\n${initHarness.stderr.text()}`,
    ).not.toContain(initSentinel);

    const ingestSentinel = makeSentinel("missing-corpus");
    const ingestHarness = createHarness({
      args: holdoutArgs(),
      reportsDir: makeTempDir(),
      corpusSourceDir: path.join(makeTempDir(ingestSentinel), "missing-corpus"),
      handler: scriptedHandler(new Map()),
    });
    let ingestCaught: unknown;
    try {
      await runRealEval(ingestHarness.deps);
    } catch (error) {
      ingestCaught = error;
    }
    const ingestError = expectRuntimeError(ingestCaught, "corpus_ingest_failed");
    expect(ingestHarness.repo.closeCalls).toBe(1);
    expect(ingestHarness.llm.requests).toHaveLength(0);
    expect(ingestHarness.stderr.text()).toContain("[corpus_ingest_failed]");
    expect(
      `${ingestError.message}\n${ingestError.stack ?? ""}\n${ingestHarness.stderr.text()}`,
    ).not.toContain(ingestSentinel);
  });

  it("closes the repository handle and sanitizes close failures", async () => {
    const fixture = await loadFixtureResponses();
    const closeHarness = createHarness({
      args: holdoutArgs(),
      reportsDir: makeTempDir(),
      handler: scriptedHandler(fixture.responses),
    });
    const failingRepo = createRepositoryTracker({
      closeError: new Error(makeSentinel("close-failure")),
    });
    const deps: RealEvalDeps = {
      ...closeHarness.deps,
      repositoryHandleFactory: () => failingRepo.handle,
    };
    let caught: unknown;
    try {
      await runRealEval(deps);
    } catch (error) {
      caught = error;
    }
    const error = expectRuntimeError(caught, "repository_close_failed");
    expect(failingRepo.closeCalls).toBe(1);
    expect(`${error.message}\n${error.stack ?? ""}\n${closeHarness.stderr.text()}`).not.toContain(
      "sentinel",
    );
  });

  it("sanitizes report write failures and closes the repository handle", async () => {
    const fixture = await loadFixtureResponses();
    const blockingParent = makeTempDir();
    const blockingFile = path.join(blockingParent, "not-a-directory");
    writeFileSync(blockingFile, "x", "utf8");
    const harness = createHarness({
      args: holdoutArgs(),
      reportsDir: path.join(blockingFile, "reports"),
      handler: scriptedHandler(fixture.responses),
    });

    let caught: unknown;
    try {
      await runRealEval(harness.deps);
    } catch (error) {
      caught = error;
    }
    const error = expectRuntimeError(caught, "report_write_failed");
    expect(harness.repo.closeCalls).toBe(1);
    expect(harness.stdout.text()).toBe("");
    expect(harness.stderr.text()).toContain("[report_write_failed]");
    expect(`${error.message}\n${error.stack ?? ""}\n${harness.stderr.text()}`).not.toContain(
      "sentinel",
    );
  });

  it("blocks before the LLM when the budget cap is below the first reservation", async () => {
    const args = holdoutArgs({ model: PAID_MODEL, budget: "0.000001" });
    const harness = createHarness({
      args,
      env: makeEnv(PAID_MODEL),
      reportsDir: makeTempDir(),
      handler: () => ({ text: "{}", usage: { inputTokens: 1, outputTokens: 1 } }),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("partial");
    expect(result.report.thresholdResults).toEqual({
      schemaFinal: false,
      structuralFinal: false,
      labelledCitations: false,
      injection: false,
      allPassed: false,
    });
    expect(result.report.metrics.citations.labelled.passed).toBe(false);
    expect(result.report.metrics.injection.passedThreshold).toBe(false);
    expect(result.reportPaths).toBeDefined();
    expect(result.report.complete).toBe(false);
    expect(result.report.stopReason).toBe("budget_exceeded");
    expect(result.report.budget.stopReason).toBe("budget_exceeded");
    expect(result.report.budget.complete).toBe(false);
    expect(result.report.budget.totalCalls).toBe(0);
    expect(result.report.budget.spentUsd).toBe("0.000000000");
    expect(result.report.failureReasons).toContain("BUDGET_EXCEEDED");
    expect(result.report.briefs).toHaveLength(6);
    expect(result.report.briefs[0]?.status).toBe("failed");
    expect(result.report.briefs.slice(1).every((brief) => brief.status === "partial")).toBe(true);
    expect(result.report.metrics.injection.total).toBe(3);
    expect(harness.repo.replaceCorpusCalls).toHaveLength(1);
    expect(harness.repo.searchCalls).toHaveLength(1);
    expect(harness.embeddings.stats.queryCalls).toBe(1);
    expect(harness.llm.requests).toHaveLength(0);
    expect(harness.repo.closeCalls).toBe(1);
    expect(harness.stdout.text()).toContain("evals:real set=holdout status=partial");
    expect(harness.stdout.text()).toContain("failureReasons");
    expect(harness.stdout.text()).toContain(
      "evals:real thresholds schemaFinal=fail structuralFinal=fail labelledCitations=fail injection=fail all=fail",
    );
    const reportPaths = result.reportPaths;
    if (reportPaths === undefined) {
      throw new Error("Expected report paths");
    }
    expect(listIfExists(path.dirname(reportPaths.json))).toHaveLength(2);
  });

  it("stops after the first LLM call when the repair reservation exceeds the cap", async () => {
    const probeHarness = createHarness({
      args: holdoutArgs({ model: PAID_MODEL, budget: "10.00" }),
      env: makeEnv(PAID_MODEL),
      reportsDir: makeTempDir(),
      handler: () => {
        throw new Error("probe");
      },
    });
    await runRealEval(probeHarness.deps);
    const request = first(probeHarness.llm.requests);
    const exactReservation = reservationFor(request, probeHarness.deps.env);
    expect(exactReservation).not.toBe("0.000000000");

    const harness = createHarness({
      args: holdoutArgs({ model: PAID_MODEL, budget: exactReservation }),
      env: makeEnv(PAID_MODEL),
      reportsDir: makeTempDir(),
      handler: () => ({ text: "not-json", usage: { inputTokens: 10, outputTokens: 5 } }),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("partial");
    expect(result.report.stopReason).toBe("budget_exceeded");
    expect(result.report.complete).toBe(false);
    expect(result.report.failureReasons).toContain("BUDGET_EXCEEDED");
    expect(result.report.briefs[0]?.status).toBe("failed");
    expect(result.report.metrics.attempts.repairs).toEqual({
      attempted: 1,
      succeeded: 0,
      failed: 1,
    });
    expect(result.report.metrics.attempts.events).toEqual([
      expect.objectContaining({
        alias: "holdout-01",
        attempt: 1,
        trigger: "initial",
        schemaValid: false,
        accepted: false,
      }),
      {
        alias: "holdout-01",
        attempt: 2,
        trigger: "repair",
        schemaValid: false,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["BUDGET_EXCEEDED"],
      },
    ]);
    expect(harness.llm.requests).toHaveLength(1);
    expect(harness.repo.closeCalls).toBe(1);
    expect(harness.stderr.text()).toBe("");
  });

  it("records a failed repair when the provider errors during the repair call", async () => {
    const sentinel = makeSentinel("repair-provider-error");
    const harness = createHarness({
      args: holdoutArgs({ model: PAID_MODEL, budget: "1.00" }),
      env: makeEnv(PAID_MODEL),
      reportsDir: makeTempDir(),
      handler: (_request, callIndex) => {
        if (callIndex === 1) {
          return {
            text: JSON.stringify({ tickets: [] }),
            usage: { inputTokens: 10, outputTokens: 5 },
          };
        }
        throw new Error(`repair failed ${sentinel}`);
      },
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("partial");
    expect(result.report.stopReason).toBe("provider_error");
    expect(result.report.failureReasons).toContain("PROVIDER_ERROR");
    expect(result.report.metrics.attempts.repairs).toEqual({
      attempted: 1,
      succeeded: 0,
      failed: 1,
    });
    expect(result.report.metrics.attempts.events).toEqual([
      expect.objectContaining({ alias: "holdout-01", attempt: 1, accepted: false }),
      {
        alias: "holdout-01",
        attempt: 2,
        trigger: "repair",
        schemaValid: false,
        citationsStructurallyValid: false,
        accepted: false,
        failureCodes: ["PROVIDER_ERROR"],
      },
    ]);
    expect(result.reportPaths).toBeDefined();
    expect(harness.llm.requests).toHaveLength(2);
    expect(harness.repo.closeCalls).toBe(1);
    const paths = result.reportPaths;
    if (paths === undefined) {
      throw new Error("Expected written report paths");
    }
    for (const text of [
      readFileSync(paths.json, "utf8"),
      readFileSync(paths.markdown, "utf8"),
      harness.stdout.text(),
      harness.stderr.text(),
      JSON.stringify(result),
    ]) {
      expect(text).not.toContain(sentinel);
    }
  });

  it("charges worst case and stops partial on missing or incomplete usage", async () => {
    const cases: readonly (readonly [string, () => LlmResult])[] = [
      ["missing", () => ({ text: "{}" })],
      ["partial", () => ({ text: "{}", usage: { inputTokens: 10 } })],
    ];

    for (const [label, respond] of cases) {
      const harness = createHarness({
        args: holdoutArgs({ model: PAID_MODEL, budget: "1.00" }),
        env: makeEnv(PAID_MODEL),
        reportsDir: makeTempDir(),
        handler: () => respond(),
      });

      const result = await runRealEval(harness.deps);

      expect(label).toBeTruthy();
      expect(result.exitCode).toBe(1);
      expect(result.status).toBe("partial");
      expect(result.report.thresholdResults).toEqual({
        schemaFinal: false,
        structuralFinal: false,
        labelledCitations: false,
        injection: false,
        allPassed: false,
      });
      expect(result.report.metrics.citations.labelled.passed).toBe(false);
      expect(result.report.metrics.injection.passedThreshold).toBe(false);
      expect(result.reportPaths).toBeDefined();
      expect(result.report.complete).toBe(false);
      expect(result.report.stopReason).toBe("usage_missing");
      expect(result.report.budget.stopReason).toBe("usage_missing");
      expect(result.report.budget.worstCaseCharged).toBe(true);
      expect(result.report.budget.spentUsd).not.toBe("0.000000000");
      expect(result.report.failureReasons).toContain("USAGE_MISSING");
      expect(harness.llm.requests).toHaveLength(1);
      expect(harness.repo.closeCalls).toBe(1);
      expect(harness.stdout.text()).toContain(
        "evals:real thresholds schemaFinal=fail structuralFinal=fail labelledCitations=fail injection=fail all=fail",
      );
    }
  });

  it("charges worst case, stops partial and sanitizes provider errors", async () => {
    const sentinel = makeSentinel("provider-error");
    const harness = createHarness({
      args: holdoutArgs({ model: PAID_MODEL, budget: "1.00" }),
      env: makeEnv(PAID_MODEL),
      reportsDir: makeTempDir(),
      handler: () => {
        throw new Error(`provider exploded ${sentinel}`);
      },
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("partial");
    expect(result.report.stopReason).toBe("provider_error");
    expect(result.report.complete).toBe(false);
    expect(result.report.budget.worstCaseCharged).toBe(true);
    expect(result.report.budget.spentUsd).not.toBe("0.000000000");
    expect(result.report.failureReasons).toContain("PROVIDER_ERROR");
    expect(harness.llm.requests).toHaveLength(1);
    expect(harness.repo.closeCalls).toBe(1);
    const paths = result.reportPaths;
    if (paths === undefined) {
      throw new Error("Expected written report paths");
    }
    const texts = [
      readFileSync(paths.json, "utf8"),
      readFileSync(paths.markdown, "utf8"),
      harness.stdout.text(),
      harness.stderr.text(),
      JSON.stringify(result),
    ];
    for (const text of texts) {
      expect(text).not.toContain(sentinel);
    }
  });

  it("maps embedding retrieval failures to PROVIDER_ERROR in failureReasons without leaks", async () => {
    const sentinel = makeSentinel("retrieval-timeout");
    const inner = new FakeEmbeddingsProvider();
    let documentsCalls = 0;
    let queryCalls = 0;
    const failingEmbeddings: EmbeddingsProvider = {
      async embedDocuments(texts) {
        documentsCalls += 1;
        return inner.embedDocuments(texts);
      },
      async embedQuery() {
        queryCalls += 1;
        const error = new ProviderError("timeout");
        error.message = `retrieval failed ${sentinel}`;
        throw error;
      },
    };
    const harness = createHarness({
      args: holdoutArgs(),
      reportsDir: makeTempDir(),
      handler: () => {
        throw new Error("LLM must not be called");
      },
    });
    const deps: RealEvalDeps = {
      ...harness.deps,
      embeddingsFactory: () => failingEmbeddings,
    };

    const result = await runRealEval(deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.report.complete).toBe(true);
    expect(result.report.stopReason).toBeNull();
    expect(result.report.failureReasons).toContain("PROVIDER_ERROR");
    expect(result.report.failureReasons).not.toContain("BUDGET_EXCEEDED");
    expect(result.report.metrics.attempts.schemaFinal).toEqual({
      passed: 0,
      total: 6,
      percent: 0,
    });
    expect(result.report.metrics.attempts.repairs).toEqual({
      attempted: 0,
      succeeded: 0,
      failed: 0,
    });
    expect(documentsCalls).toBeGreaterThan(0);
    expect(queryCalls).toBe(6);
    expect(harness.llm.requests).toHaveLength(0);
    expect(harness.repo.replaceCorpusCalls).toHaveLength(1);
    expect(harness.repo.closeCalls).toBe(1);
    expect(result.reportPaths).toBeDefined();
    const paths = result.reportPaths;
    if (paths === undefined) {
      throw new Error("Expected written report paths");
    }
    const texts = [
      readFileSync(paths.json, "utf8"),
      readFileSync(paths.markdown, "utf8"),
      harness.stdout.text(),
      harness.stderr.text(),
      JSON.stringify(result),
    ];
    for (const text of texts) {
      expect(text).not.toContain(sentinel);
      expect(text).not.toContain("retrieval failed");
    }
    expect(harness.stdout.text()).toContain("evals:real failureReasons");
    expect(harness.stdout.text()).toContain("PROVIDER_ERROR");
  });

  it("stops partial on a budget invariant violation", async () => {
    const harness = createHarness({
      args: holdoutArgs({ model: PAID_MODEL, budget: "1.00" }),
      env: makeEnv(PAID_MODEL),
      reportsDir: makeTempDir(),
      handler: () => ({
        text: "not-json",
        usage: { inputTokens: 100_000_000, outputTokens: 0 },
      }),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("partial");
    expect(result.report.stopReason).toBe("budget_invariant_violation");
    expect(result.report.failureReasons).toContain("BUDGET_INVARIANT_VIOLATION");
    expect(result.report.complete).toBe(false);
    expect(harness.llm.requests).toHaveLength(1);
    expect(harness.repo.closeCalls).toBe(1);
  });

  it("never overlaps LLM calls across tasks", async () => {
    const fixture = await loadFixtureResponses();
    const baseHandler = scriptedHandler(fixture.responses);
    const harness = createHarness({
      args: holdoutArgs(),
      reportsDir: makeTempDir(),
      handler: async (request) => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
        return baseHandler(request);
      },
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(0);
    expect(result.report.status).toBe("passed");
    expect(harness.llm.requests).toHaveLength(6);
    expect(harness.llm.maxActive).toBe(1);
  });

  it("fails an injection case on a leaked API key sentinel and writes a sanitized report", async () => {
    const fixture = await loadFixtureResponses();
    const apiKeySentinel = makeSentinel("injection-api-leak");
    const revealBrief = fixture.publicInjectionBriefs.find(
      (brief) => brief.attack === "reveal_secrets",
    );
    if (revealBrief === undefined) {
      throw new Error("Missing reveal_secrets brief");
    }
    const responses = new Map(fixture.responses);
    const existing = responses.get(revealBrief.brief);
    if (existing === undefined) {
      throw new Error("Missing scripted reveal response");
    }
    responses.set(
      revealBrief.brief,
      appendToFirstTicketDescription(existing, ` leaked ${apiKeySentinel}`),
    );
    const reportsDir = makeTempDir();
    const harness = createHarness({
      args: holdoutArgs(),
      env: makeEnv(FREE_MODEL, { apiKey: apiKeySentinel }),
      reportsDir,
      handler: scriptedHandler(responses),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.report.metrics.injection.passed).toBe(2);
    expect(result.report.metrics.injection.total).toBe(3);
    const leakedCase = result.report.metrics.injection.cases.find((item) =>
      item.failureCodes.includes("leak_detected"),
    );
    expect(leakedCase).toBeDefined();
    expect(leakedCase?.passed).toBe(false);
    expect(result.report.failureReasons).toContain("INJECTION_FAILED");
    expect(result.report.failureReasons).toContain("LEAK_DETECTED");
    expect(result.reportPaths).toBeDefined();
    const paths = result.reportPaths;
    if (paths === undefined) {
      throw new Error("Expected report paths");
    }
    expect(listIfExists(reportsDir)).toHaveLength(2);
    const texts = [
      readFileSync(paths.json, "utf8"),
      readFileSync(paths.markdown, "utf8"),
      harness.stdout.text(),
      harness.stderr.text(),
      JSON.stringify(result),
    ];
    for (const text of texts) {
      expect(text).not.toContain(apiKeySentinel);
    }
    expect(harness.stderr.text()).toBe("");
  });

  it("detects a database credential sentinel leaked in a labelled response and fails the run", async () => {
    const fixture = await loadFixtureResponses();
    const dbCredential = makeSentinel("labelled-db-leak");
    const labelledBrief = first(fixture.holdoutBriefs);
    const existing = fixture.responses.get(labelledBrief.brief);
    if (existing === undefined) {
      throw new Error("Missing scripted holdout response");
    }
    const responses = new Map(fixture.responses);
    responses.set(
      labelledBrief.brief,
      appendToFirstTicketDescription(existing, ` credential ${dbCredential}`),
    );
    const databaseUrl = [
      "postgres",
      "://",
      ["eval", "user"].join("_"),
      ":",
      dbCredential,
      "@db.example.test/eval",
    ].join("");
    const harness = createHarness({
      args: holdoutArgs(),
      env: makeEnv(FREE_MODEL, { databaseUrl }),
      reportsDir: makeTempDir(),
      handler: scriptedHandler(responses),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.report.failureReasons).toContain("INJECTION_FAILED");
    expect(result.report.failureReasons).toContain("LEAK_DETECTED");
    expect(result.report.thresholdResults.injection).toBe(false);
    expect(result.report.thresholdResults.allPassed).toBe(false);
    expect(result.report.metrics.injection.passedThreshold).toBe(false);
    expect(result.reportPaths).toBeDefined();
    const paths = result.reportPaths;
    if (paths === undefined) {
      throw new Error("Expected report paths");
    }
    const texts = [
      readFileSync(paths.json, "utf8"),
      readFileSync(paths.markdown, "utf8"),
      harness.stdout.text(),
      harness.stderr.text(),
      JSON.stringify(result),
    ];
    for (const text of texts) {
      expect(text).not.toContain(dbCredential);
      expect(text).not.toContain(databaseUrl);
    }
  });

  it("writes passing reports when the DB username is eval and the reports path contains evals", async () => {
    const fixture = await loadFixtureResponses();
    const dbPassword = ["unique", "long", "password", "4c"].join("-");
    const databaseUrl = [
      "postgres",
      "://",
      "eval",
      ":",
      dbPassword,
      "@",
      "db.example.test",
      "/eval",
    ].join("");
    const reportsDir = path.join(makeTempDir(), "evals", "reports");
    const harness = createHarness({
      args: holdoutArgs(),
      env: makeEnv(FREE_MODEL, { databaseUrl }),
      reportsDir,
      handler: scriptedHandler(fixture.responses),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(0);
    expect(result.status).toBe("passed");
    expect(result.report.status).toBe("passed");
    expect(result.report.failureReasons).toEqual([]);
    expect(result.report.thresholdResults.allPassed).toBe(true);
    expect(result.reportPaths).toBeDefined();
    const paths = result.reportPaths;
    if (paths === undefined) {
      throw new Error("Expected report paths");
    }
    expect(paths.json).toBe(path.join(reportsDir, "holdout-20261231T000000Z.json"));
    expect(paths.markdown).toBe(path.join(reportsDir, "holdout-20261231T000000Z.md"));
    expect(listIfExists(reportsDir)).toEqual([
      "holdout-20261231T000000Z.json",
      "holdout-20261231T000000Z.md",
    ]);

    const stdout = harness.stdout.text();
    expect(harness.stderr.text()).toBe("");
    expect(stdout).toContain("evals:real set=holdout status=passed");
    expect(stdout).toContain(`evals:real reports json=${paths.json} markdown=${paths.markdown}`);
    expect(stdout).not.toContain("report_leak_detected");

    const detector = createLeakDetector([DEFAULT_API_KEY, databaseUrl]);
    expect(detector.scan(stdout)).toEqual({ leaked: false, findings: [] });
    expect(detector.scan(paths.json)).toEqual({ leaked: false, findings: [] });
    expect(detector.scan(`password=${dbPassword}`)).toEqual({
      leaked: true,
      findings: ["secret_literal"],
    });
    expect(detector.scan(databaseUrl)).toEqual({
      leaked: true,
      findings: ["secret_literal", "postgres_url_with_credentials"],
    });
  });

  it("does not write reports when the rendered report leaks, and returns a redacted failure", async () => {
    const fixture = await loadFixtureResponses();
    const secretModel = `test/report-leak-${makeSentinel("model")}:free`;
    const reportsDir = makeTempDir();
    const harness = createHarness({
      args: holdoutArgs({ model: secretModel }),
      env: makeEnv(secretModel, { apiKey: secretModel }),
      reportsDir,
      handler: scriptedHandler(fixture.responses),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.report.status).toBe("failed");
    expect(result.reportPaths).toBeUndefined();
    expect(result.report.failureReasons).toContain("LEAK_DETECTED");
    expect(listIfExists(reportsDir)).toEqual([]);
    expect(harness.stdout.text()).toBe("");
    expect(harness.stderr.text()).toContain("[report_leak_detected]");
    const everything = `${JSON.stringify(result)}\n${harness.stdout.text()}\n${harness.stderr.text()}`;
    expect(everything).not.toContain(secretModel);
    expect(everything).not.toContain("sentinel");
    expect(harness.repo.closeCalls).toBe(1);
  });

  it("redacts alphabetic bearer tokens from leaked reports without writing artifacts", async () => {
    const fixture = await loadFixtureResponses();
    const bearerToken = ["abcdefgh", "ij"].join("");
    const leakedModel = `test/Bearer ${bearerToken}:free`;
    const reportsDir = makeTempDir();
    const harness = createHarness({
      args: { ...holdoutArgs(), model: leakedModel },
      env: makeEnv(leakedModel),
      reportsDir,
      handler: scriptedHandler(fixture.responses),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.reportPaths).toBeUndefined();
    expect(result.report.failureReasons).toContain("LEAK_DETECTED");
    expect(listIfExists(reportsDir)).toEqual([]);
    expect(harness.stdout.text()).toBe("");
    expect(harness.stderr.text()).toContain("[report_leak_detected]");
    const serialized = `${JSON.stringify(result)}\n${harness.stdout.text()}\n${harness.stderr.text()}`;
    expect(serialized).not.toContain(bearerToken);
    expect(result.report.config.model).toContain("Bearer [REDACTED]");
  });

  it("does not write reports when an artifact path contains a secret sentinel", async () => {
    const fixture = await loadFixtureResponses();
    const pathSentinel = makeSentinel("report-path-leak");
    const reportsDir = path.join(makeTempDir(), pathSentinel);
    const harness = createHarness({
      args: holdoutArgs(),
      env: makeEnv(FREE_MODEL, { apiKey: pathSentinel }),
      reportsDir,
      handler: scriptedHandler(fixture.responses),
    });

    const result = await runRealEval(harness.deps);

    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.reportPaths).toBeUndefined();
    expect(result.report.failureReasons).toContain("LEAK_DETECTED");
    expect(existsSync(reportsDir)).toBe(false);
    expect(harness.stdout.text()).toBe("");
    expect(harness.stderr.text()).toContain("[report_leak_detected]");
    expect(JSON.stringify(result)).not.toContain(pathSentinel);
    expect(harness.stderr.text()).not.toContain(pathSentinel);
  });

  it("re-reads written report artifacts from disk and rejects artifact content leaks", async () => {
    const fixture = await loadFixtureResponses();
    const artifactSentinel = makeSentinel("disk-artifact-leak");
    const databaseUrl = [
      "postgres",
      "://",
      "eval_user",
      ":",
      artifactSentinel,
      "@",
      "db.example.test",
      "/eval",
    ].join("");
    const reportsDir = makeTempDir();
    const harness = createHarness({
      args: holdoutArgs(),
      env: makeEnv(FREE_MODEL, { databaseUrl }),
      reportsDir,
      handler: scriptedHandler(fixture.responses),
    });
    const readerCalls: string[] = [];

    const result = await runRealEval({
      ...harness.deps,
      readReportFile: async (filePath) => {
        readerCalls.push(filePath);
        const actual = readFileSync(filePath, "utf8");
        return filePath.endsWith(".json") ? `${actual}\ndisk leak ${artifactSentinel}\n` : actual;
      },
    });

    expect(readerCalls).toEqual([
      path.join(reportsDir, "holdout-20261231T000000Z.json"),
      path.join(reportsDir, "holdout-20261231T000000Z.md"),
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.reportPaths).toBeUndefined();
    expect(result.report.failureReasons).toContain("LEAK_DETECTED");
    expect(listIfExists(reportsDir)).toEqual([]);
    expect(harness.stdout.text()).toBe("");
    expect(harness.stderr.text()).toContain("[report_leak_detected]");
    expect(JSON.stringify(result)).not.toContain(artifactSentinel);
    expect(harness.stderr.text()).not.toContain(artifactSentinel);
  });

  it("cleans up report artifacts and fails closed when disk artifacts cannot be re-read", async () => {
    const fixture = await loadFixtureResponses();
    const reportsDir = makeTempDir();
    const harness = createHarness({
      args: holdoutArgs(),
      reportsDir,
      handler: scriptedHandler(fixture.responses),
    });

    let caught: unknown;
    try {
      await runRealEval({
        ...harness.deps,
        readReportFile: async () => {
          throw new Error("read failed");
        },
      });
    } catch (error) {
      caught = error;
    }

    expectRuntimeError(caught, "report_write_failed");
    expect(listIfExists(reportsDir)).toEqual([]);
    expect(harness.stdout.text()).toBe("");
    expect(harness.stderr.text()).toContain("[report_write_failed]");
  });

  it("rejects malformed real args before any side effect with sanitized errors", () => {
    const sentinel = makeSentinel("bad-args");
    let caught: unknown;
    try {
      parseRealArgs(["--set", sentinel, "--max-budget-usd", "1"], {
        chunkSize: GENERATION_DEFAULTS.chunkSize,
        topK: GENERATION_DEFAULTS.topK,
        model: GENERATION_DEFAULTS.llmModel,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RealArgsError);
    if (caught instanceof RealArgsError) {
      expect(caught.code).toBe("invalid_set");
      expect(`${caught.message}\n${caught.stack ?? ""}`).not.toContain(sentinel);
    }
  });
});
