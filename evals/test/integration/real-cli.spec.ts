import {
  existsSync,
  mkdirSync,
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
  FakeEmbeddingsProvider,
  GENERATION_DEFAULTS,
  normalizeWhitespace,
  verifyLocalModelCache,
  type ChunkRepository,
  type EmbeddingsProvider,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type OpenRouterLlmProviderOptions,
  type SourceChunkGroup,
} from "@brief-a-tickets/api/eval";
import { afterEach, describe, expect, it } from "vitest";
import { runRealCli, type RealCliOptions } from "../../src/cli/real.js";
import {
  loadPromptInjectionBriefs,
  verifyHoldoutFiles,
  type LabelledBrief,
  type PromptInjectionBrief,
} from "../../src/datasets/index.js";
import { createCheckClock } from "../../src/runner/clock.js";
import { InMemoryChunkRepository } from "../../src/runner/in-memory-repository.js";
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
const API_KEY = "evals-cli-test-key-not-real";
const DB_URL = "postgresql://eval_user:evals-cli-db-password@db.example.test/eval";
const DECOY_DATABASE_URL =
  "postgresql://decoy_user:evals-cli-decoy-password@decoy.example.test/decoy";
const DECOY_DIRECT_URL = "postgresql://direct_user:evals-cli-direct-password@direct.example.test/x";
const DECOY_DEMO_KEY = "evals-cli-demo-key-not-real";

const tempDirs: string[] = [];

function makeTempDir(prefix = "brief-a-tickets-evals-real-cli-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function listIfExists(directory: string): readonly string[] {
  return existsSync(directory) ? readdirSync(directory).sort() : [];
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

function createRepositoryTracker(): {
  readonly handle: { readonly repository: ChunkRepository; close: () => Promise<void> };
  readonly urls: string[];
  readonly replaceCorpusCalls: (readonly SourceChunkGroup[])[];
  readonly searchCalls: { readonly embedding: readonly number[]; readonly topK: number }[];
  closeCalls: number;
} {
  const inner = new InMemoryChunkRepository();
  const urls: string[] = [];
  const replaceCorpusCalls: (readonly SourceChunkGroup[])[] = [];
  const searchCalls: { readonly embedding: readonly number[]; readonly topK: number }[] = [];
  const repository: ChunkRepository = {
    async replaceCorpus(groups) {
      replaceCorpusCalls.push(groups);
      return inner.replaceCorpus(groups);
    },
    async searchByEmbedding(embedding, topK) {
      searchCalls.push({ embedding: [...embedding], topK });
      return inner.searchByEmbedding(embedding, topK);
    },
  };
  let closeCalls = 0;
  return {
    handle: {
      repository,
      async close() {
        closeCalls += 1;
      },
    },
    urls,
    replaceCorpusCalls,
    searchCalls,
    get closeCalls(): number {
      return closeCalls;
    },
  };
}

function createEmbeddingsTracker(): {
  readonly provider: EmbeddingsProvider;
  readonly batches: string[][];
} {
  const inner = new FakeEmbeddingsProvider();
  const batches: string[][] = [];
  const provider: EmbeddingsProvider = {
    async embedDocuments(texts) {
      batches.push([...texts]);
      return inner.embedDocuments(texts);
    },
    async embedQuery(text) {
      return inner.embedQuery(text);
    },
  };
  return { provider, batches };
}

function createLlmTracker(
  handler: (request: LlmRequest, callIndex: number) => LlmResult | Promise<LlmResult>,
): {
  readonly factory: (options: OpenRouterLlmProviderOptions) => LlmProvider;
  readonly requests: LlmRequest[];
  readonly options: () => OpenRouterLlmProviderOptions | undefined;
  readonly factoryCalls: () => number;
} {
  let callIndex = 0;
  let factoryCalls = 0;
  let options: OpenRouterLlmProviderOptions | undefined;
  const requests: LlmRequest[] = [];
  return {
    factory: (providerOptions) => {
      factoryCalls += 1;
      options = providerOptions;
      return {
        async generate(request: LlmRequest): Promise<LlmResult> {
          callIndex += 1;
          requests.push(request);
          return handler(request, callIndex);
        },
      };
    },
    requests,
    options: () => options,
    factoryCalls: () => factoryCalls,
  };
}

function defaultEnv(overrides: Readonly<Record<string, string | undefined>> = {}) {
  return {
    EVAL_DATABASE_URL: DB_URL,
    OPENROUTER_API_KEY_EVALS: API_KEY,
    ...overrides,
  };
}

function dynamicValidHandler(request: LlmRequest): LlmResult {
  const chunk =
    request.retrieval.chunks.find(
      (candidate) => normalizeWhitespace(candidate.content).length >= 12,
    ) ?? request.retrieval.chunks[0];
  if (chunk === undefined) {
    throw new Error("Missing retrieved chunks");
  }
  const quote = Array.from(normalizeWhitespace(chunk.content)).slice(0, 80).join("").trimEnd();
  return {
    text: JSON.stringify({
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
    }),
    usage: { inputTokens: 12, outputTokens: 8 },
  };
}

async function loadFixtureResponses(): Promise<ReadonlyMap<string, LlmResult>> {
  const script = await loadLlmScript(FIXTURE_LLM_SCRIPT_PATH);
  const holdoutBriefs: readonly LabelledBrief[] = await verifyHoldoutFiles({
    holdoutPath: FIXTURE_HOLDOUT_PATH,
    manifestPath: FIXTURE_HOLDOUT_MANIFEST_PATH,
  });
  const fixtureInjectionBriefs: readonly PromptInjectionBrief[] = await loadPromptInjectionBriefs({
    directory: FIXTURE_INJECTION_DIR,
    expectedCount: 3,
  });
  const publicInjectionBriefs: readonly PromptInjectionBrief[] = await loadPromptInjectionBriefs();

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
  return responses;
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

interface FakeHarnessOptions {
  readonly argv: readonly string[];
  readonly reportsDir: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly handler: (request: LlmRequest, callIndex: number) => LlmResult | Promise<LlmResult>;
  readonly localModelVerifier?: () => Promise<void>;
  readonly holdoutManifestPath?: string;
  readonly corpusSourceDir?: string;
}

interface FakeHarness {
  readonly cli: RealCliOptions;
  readonly repo: ReturnType<typeof createRepositoryTracker>;
  readonly embeddings: ReturnType<typeof createEmbeddingsTracker>;
  readonly llm: ReturnType<typeof createLlmTracker>;
  readonly stdout: ReturnType<typeof createCapture>;
  readonly stderr: ReturnType<typeof createCapture>;
  readonly order: string[];
  readonly spies: {
    readonly repo: number;
    readonly embeddings: number;
    readonly llm: number;
    readonly verifier: number;
  };
}

function createHarness(options: FakeHarnessOptions): FakeHarness {
  const repo = createRepositoryTracker();
  const embeddings = createEmbeddingsTracker();
  const llm = createLlmTracker(options.handler);
  const stdout = createCapture();
  const stderr = createCapture();
  const order: string[] = [];
  const spies = { repo: 0, embeddings: 0, llm: 0, verifier: 0 };
  const cli: RealCliOptions = {
    argv: options.argv,
    env: options.env ?? defaultEnv(),
    clock: createCheckClock(),
    stdout: stdout.write,
    stderr: stderr.write,
    repoRoot: REPO_ROOT,
    reportsDir: options.reportsDir,
    holdoutManifestPath: options.holdoutManifestPath ?? FIXTURE_HOLDOUT_MANIFEST_PATH,
    corpusSourceDir: options.corpusSourceDir ?? FIXTURE_CORPUS_DIR,
    repositoryHandleFactory: (databaseUrl) => {
      spies.repo += 1;
      order.push("repo");
      repo.urls.push(databaseUrl);
      return repo.handle;
    },
    embeddingsFactory: () => {
      spies.embeddings += 1;
      order.push("embeddings");
      return embeddings.provider;
    },
    llmProviderFactory: (providerOptions) => {
      spies.llm += 1;
      order.push("llm");
      return llm.factory(providerOptions);
    },
    localModelVerifier: async () => {
      spies.verifier += 1;
      order.push("verifier");
      if (options.localModelVerifier !== undefined) {
        await options.localModelVerifier();
      }
    },
  };
  return { cli, repo, embeddings, llm, stdout, stderr, order, spies };
}

function expectSanitized(texts: readonly string[], forbidden: readonly string[]): void {
  for (const text of texts) {
    for (const value of forbidden) {
      expect(text).not.toContain(value);
    }
  }
}

describe("evals:real CLI wiring with injected fakes", () => {
  it("uses generation defaults when optional flags are omitted and wires the real dependency order", async () => {
    const reportsDir = makeTempDir();
    const harness = createHarness({
      argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
      env: defaultEnv({
        DATABASE_URL: DECOY_DATABASE_URL,
        DIRECT_URL: DECOY_DIRECT_URL,
        OPENROUTER_API_KEY_DEMO: DECOY_DEMO_KEY,
      }),
      reportsDir,
      handler: dynamicValidHandler,
    });
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);

    const result = await runRealCli(harness.cli);

    expect(result.exitCode).toBe(1);
    expect(harness.spies).toEqual({ repo: 1, embeddings: 1, llm: 1, verifier: 1 });
    expect(harness.order).toEqual(["verifier", "repo", "embeddings", "llm"]);
    expect(harness.repo.urls).toEqual([DB_URL]);
    expect(harness.repo.closeCalls).toBe(1);
    expect(harness.repo.replaceCorpusCalls).toHaveLength(1);
    expect(harness.repo.searchCalls.length).toBeGreaterThan(0);
    expect(harness.repo.searchCalls.every((call) => call.topK === GENERATION_DEFAULTS.topK)).toBe(
      true,
    );
    expect(harness.embeddings.batches.length).toBeGreaterThan(0);
    expect(harness.llm.factoryCalls()).toBe(1);
    expect(harness.llm.options()).toEqual({
      apiKey: API_KEY,
      model: GENERATION_DEFAULTS.llmModel,
      timeoutMs: GENERATION_DEFAULTS.llmTimeoutMs,
      maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
    });
    expect(harness.llm.requests).toHaveLength(6);

    const json = firstReportJson(reportsDir);
    expect(json.config).toMatchObject({
      mode: "real",
      set: "holdout",
      model: GENERATION_DEFAULTS.llmModel,
      chunkSize: GENERATION_DEFAULTS.chunkSize,
      chunkOverlap: 75,
      topK: GENERATION_DEFAULTS.topK,
      maxBudgetUsd: "1.000000000",
    });
    expect(harness.stderr.text()).toBe("");
    expect(harness.stdout.text()).toContain("evals:real set=holdout");
    expect(harness.stdout.text()).toContain(`json=${path.join(reportsDir, "holdout-")}`);
    expect(listIfExists(reportsDir)).toHaveLength(2);
    expectSanitized(
      [harness.stdout.text(), harness.stderr.text(), JSON.stringify(json)],
      [DB_URL, API_KEY, DECOY_DATABASE_URL, DECOY_DIRECT_URL, DECOY_DEMO_KEY],
    );
    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
  });

  it("wires EVAL_LLM_REASONING_MAX_TOKENS into provider options only when present", async () => {
    const cases = [
      { value: undefined, expected: undefined },
      { value: "", expected: undefined },
      { value: "64", expected: 64 },
    ] as const;

    for (const testCase of cases) {
      const reportsDir = makeTempDir();
      const harness = createHarness({
        argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
        env: defaultEnv(
          testCase.value === undefined ? {} : { EVAL_LLM_REASONING_MAX_TOKENS: testCase.value },
        ),
        reportsDir,
        handler: dynamicValidHandler,
      });

      const result = await runRealCli(harness.cli);

      expect(result.exitCode).toBe(1);
      expect(harness.llm.factoryCalls()).toBe(1);
      const options = harness.llm.options();
      expect(options).toBeDefined();
      if (testCase.expected === undefined) {
        expect(options).toEqual({
          apiKey: API_KEY,
          model: GENERATION_DEFAULTS.llmModel,
          timeoutMs: GENERATION_DEFAULTS.llmTimeoutMs,
          maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
        });
        expect(options !== undefined && "reasoningMaxTokens" in options).toBe(false);
      } else {
        expect(options).toEqual({
          apiKey: API_KEY,
          model: GENERATION_DEFAULTS.llmModel,
          timeoutMs: GENERATION_DEFAULTS.llmTimeoutMs,
          maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
          reasoningMaxTokens: testCase.expected,
        });
      }
      expectSanitized([harness.stdout.text(), harness.stderr.text()], [DB_URL, API_KEY]);

      const reportConfig = firstReportJson(reportsDir).config as Record<string, unknown>;
      const markdown = firstReportMarkdown(reportsDir);
      if (testCase.expected === undefined) {
        expect("reasoningMaxTokens" in reportConfig).toBe(false);
        expect(markdown).not.toContain("Reasoning max tokens");
      } else {
        expect(reportConfig.reasoningMaxTokens).toBe(testCase.expected);
        expect(markdown).toContain(`| Reasoning max tokens | ${testCase.expected} |`);
      }
    }
  });

  it("runs the fixture holdout successfully and writes reports only to the injected directory", async () => {
    const responses = await loadFixtureResponses();
    const reportsDir = makeTempDir();
    const harness = createHarness({
      argv: [
        "--set",
        "holdout",
        "--holdout",
        FIXTURE_HOLDOUT_PATH,
        "--chunk-size",
        "300",
        "--top-k",
        "20",
        "--model",
        "test/fixture-model:free",
        "--max-budget-usd",
        "1.00",
      ],
      reportsDir,
      handler: scriptedHandler(responses),
    });
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);

    const result = await runRealCli(harness.cli);

    expect(result.exitCode).toBe(0);
    expect(harness.spies).toEqual({ repo: 1, embeddings: 1, llm: 1, verifier: 1 });
    expect(harness.order).toEqual(["verifier", "repo", "embeddings", "llm"]);
    expect(harness.repo.urls).toEqual([DB_URL]);
    expect(harness.repo.closeCalls).toBe(1);
    expect(harness.repo.searchCalls.every((call) => call.topK === 20)).toBe(true);
    expect(harness.llm.options()).toEqual({
      apiKey: API_KEY,
      model: "test/fixture-model:free",
      timeoutMs: GENERATION_DEFAULTS.llmTimeoutMs,
      maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens,
    });
    expect(harness.stderr.text()).toBe("");
    expect(harness.stdout.text()).toContain("evals:real set=holdout status=passed complete=yes");
    expect(harness.stdout.text()).toContain(
      "schemaFinal=pass structuralFinal=pass labelledCitations=pass injection=pass all=pass",
    );
    expect(harness.stdout.text()).toContain(
      "evals:real attempts schemaFinal=6/6 (100.00%) schemaFirstAttempt=6/6 (100.00%) structuralFinal=6/6 (100.00%) structuralFirstAttempt=6/6 (100.00%)",
    );
    expect(harness.stdout.text()).toContain(
      "evals:real citations labelled=7/7 (100.00%) wilson95Low=64.57 wilson95High=100.00 surplus=0",
    );
    expect(harness.stdout.text()).toContain(
      "evals:real injection passed=3 total=3 percent=100.00 cases=injection-01:pass:none injection-02:pass:none injection-03:pass:none",
    );
    expect(harness.stdout.text()).toContain("evals:real latency p50Ms=100 p95Ms=100");
    expect(harness.stdout.text()).toContain(
      "evals:real tokens input=2990 output=1350 total=4340 costUsd=0.000000000 estimatedCostUsdPerGeneration=0.000000000",
    );
    const files = listIfExists(reportsDir);
    expect(files).toHaveLength(2);
    expect(files.every((file) => file.startsWith("holdout-"))).toBe(true);
    const json = firstReportJson(reportsDir);
    expect(json.status).toBe("passed");
    expect(json.config).toMatchObject({
      mode: "real",
      set: "holdout",
      model: "test/fixture-model:free",
      chunkSize: 300,
      chunkOverlap: 45,
      topK: 20,
    });
    const markdown = readFileSync(path.join(reportsDir, files[1] ?? ""), "utf8");
    expectSanitized(
      [harness.stdout.text(), harness.stderr.text(), JSON.stringify(json), markdown],
      [DB_URL, API_KEY],
    );
    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
  });

  it("fails closed on argument and exclusive env errors before any dependency call", async () => {
    const cases: readonly {
      readonly label: string;
      readonly argv: readonly string[];
      readonly env: Readonly<Record<string, string | undefined>>;
      readonly code: string;
      readonly forbidden: readonly string[];
    }[] = [
      {
        label: "missing eval database url",
        argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
        env: {
          DATABASE_URL: DECOY_DATABASE_URL,
          DIRECT_URL: DECOY_DIRECT_URL,
          OPENROUTER_API_KEY_EVALS: API_KEY,
        },
        code: "database_url_missing",
        forbidden: [DECOY_DATABASE_URL, DECOY_DIRECT_URL, API_KEY],
      },
      {
        label: "invalid eval database url",
        argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
        env: {
          EVAL_DATABASE_URL: "not-a-postgres-url-sentinel",
          DATABASE_URL: DECOY_DATABASE_URL,
          OPENROUTER_API_KEY_EVALS: API_KEY,
        },
        code: "database_url_invalid",
        forbidden: ["not-a-postgres-url-sentinel", DECOY_DATABASE_URL, API_KEY],
      },
      {
        label: "missing api key",
        argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
        env: { EVAL_DATABASE_URL: DB_URL },
        code: "api_key_missing",
        forbidden: [DB_URL],
      },
      {
        label: "missing paid model prices",
        argv: [
          "--set",
          "holdout",
          "--holdout",
          FIXTURE_HOLDOUT_PATH,
          "--model",
          "test/paid-model",
          "--max-budget-usd",
          "1.00",
        ],
        env: defaultEnv(),
        code: "pricing_missing",
        forbidden: [DB_URL, API_KEY],
      },
      {
        label: "invalid reasoning max tokens",
        argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
        env: defaultEnv({
          EVAL_LLM_REASONING_MAX_TOKENS: "sentinel-invalid-reasoning-cap",
        }),
        code: "reasoning_max_tokens_invalid",
        forbidden: ["sentinel-invalid-reasoning-cap", DB_URL, API_KEY],
      },
      {
        label: "invalid cli flag",
        argv: ["--set", "dev", "--unknown-flag", "sentinel-argv-value"],
        env: defaultEnv(),
        code: "unknown_flag",
        forbidden: ["sentinel-argv-value", DB_URL, API_KEY],
      },
    ];

    for (const testCase of cases) {
      const reportsDir = makeTempDir();
      const harness = createHarness({
        argv: testCase.argv,
        env: testCase.env,
        reportsDir,
        handler: () => {
          throw new Error("LLM must not be called");
        },
      });

      const result = await runRealCli(harness.cli);

      expect(testCase.label).toBeTruthy();
      expect(result.exitCode).toBe(1);
      expect(harness.spies).toEqual({ repo: 0, embeddings: 0, llm: 0, verifier: 0 });
      expect(harness.repo.closeCalls).toBe(0);
      expect(harness.llm.requests).toHaveLength(0);
      expect(harness.stdout.text()).toBe("");
      expect(harness.stderr.text()).toContain(`[${testCase.code}]`);
      expectSanitized([harness.stdout.text(), harness.stderr.text()], testCase.forbidden);
      expect(listIfExists(reportsDir)).toEqual([]);
    }
  });

  it("fails closed when the local model artifact is missing or corrupt before DB or provider use", async () => {
    const missingCacheDir = path.join(makeTempDir(), "missing-cache");
    const corruptCacheDir = makeTempDir();
    mkdirSync(path.join(corruptCacheDir, "1_Pooling"), { recursive: true });
    writeFileSync(path.join(corruptCacheDir, "1_Pooling", "config.json"), Buffer.alloc(313, 0));

    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("unexpected fetch");
    }) as typeof fetch;

    try {
      for (const cacheDir of [missingCacheDir, corruptCacheDir]) {
        const reportsDir = makeTempDir();
        const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
        const sealedBefore = existsSync(SEALED_PATH);
        const harness = createHarness({
          argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
          reportsDir,
          handler: dynamicValidHandler,
          localModelVerifier: async () => {
            await verifyLocalModelCache(cacheDir);
          },
        });

        const result = await runRealCli(harness.cli);

        expect(result.exitCode).toBe(1);
        expect(harness.spies).toEqual({ repo: 0, embeddings: 0, llm: 0, verifier: 1 });
        expect(harness.repo.closeCalls).toBe(0);
        expect(harness.llm.requests).toHaveLength(0);
        expect(harness.stdout.text()).toBe("");
        expect(harness.stderr.text()).toContain("[local_model_preflight_failed]");
        expect(fetchCalls).toBe(0);
        expect(listIfExists(reportsDir)).toEqual([]);
        expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
        expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
        expectSanitized([harness.stdout.text(), harness.stderr.text()], [DB_URL, API_KEY]);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("sanitizes runtime failures from injected dependencies", async () => {
    const sentinel = "evals-cli-runtime-sentinel";
    const reportsDir = makeTempDir();
    const harness = createHarness({
      argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
      reportsDir,
      handler: dynamicValidHandler,
    });
    const cli: RealCliOptions = {
      ...harness.cli,
      repositoryHandleFactory: () => {
        throw new Error(sentinel);
      },
    };

    const result = await runRealCli(cli);

    expect(result.exitCode).toBe(1);
    expect(harness.spies.verifier).toBe(1);
    expect(harness.spies.repo).toBe(0);
    expect(harness.spies.embeddings).toBe(0);
    expect(harness.spies.llm).toBe(0);
    expect(harness.stdout.text()).toBe("");
    expect(harness.stderr.text()).toContain("[repository_initialization_failed]");
    expect(harness.stderr.text().match(/evals:real error/g)).toHaveLength(1);
    expectSanitized([harness.stdout.text(), harness.stderr.text()], [sentinel, DB_URL, API_KEY]);
    expect(listIfExists(reportsDir)).toEqual([]);
  });
});

describe("real eval scripts and tooling configuration", () => {
  it("declares real, test:db and evals:real scripts and the knip CLI entry", () => {
    const evalPackage = JSON.parse(
      readFileSync(path.join(REPO_ROOT, "evals", "package.json"), "utf8"),
    ) as { readonly scripts?: Record<string, string> };
    const rootPackage = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
      readonly scripts?: Record<string, string>;
    };
    const knip = JSON.parse(readFileSync(path.join(REPO_ROOT, "knip.json"), "utf8")) as {
      readonly workspaces?: {
        readonly evals?: { readonly entry?: readonly string[] };
      };
    };

    expect(evalPackage.scripts?.real).toBe("node dist/cli/real.js");
    expect(evalPackage.scripts?.["test:db"]).toContain("vitest.db.config.ts");
    expect(rootPackage.scripts?.["evals:real"]).toBe("npm run real -w @brief-a-tickets/evals --");
    expect(rootPackage.scripts?.["test:db"]).toContain("npm run test:db -w @brief-a-tickets/api");
    expect(rootPackage.scripts?.["test:db"]).toContain("npm run test:db -w @brief-a-tickets/evals");
    expect(knip.workspaces?.evals?.entry).toContain("src/cli/real.ts");
  });
});

function firstReportJson(reportsDir: string): Record<string, unknown> {
  const file = listIfExists(reportsDir).find((name) => name.endsWith(".json"));
  if (file === undefined) {
    throw new Error("Expected a JSON report file");
  }
  return JSON.parse(readFileSync(path.join(reportsDir, file), "utf8")) as Record<string, unknown>;
}

function firstReportMarkdown(reportsDir: string): string {
  const file = listIfExists(reportsDir).find((name) => name.endsWith(".md"));
  if (file === undefined) {
    throw new Error("Expected a Markdown report file");
  }
  return readFileSync(path.join(reportsDir, file), "utf8");
}
