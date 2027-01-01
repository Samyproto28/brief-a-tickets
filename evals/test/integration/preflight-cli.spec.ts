import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GENERATION_DEFAULTS } from "@brief-a-tickets/api/eval";
import { afterEach, describe, expect, it } from "vitest";
import { parseRealArgs } from "../../src/cli/args.js";
import { runPreflightCli, type PreflightCliOptions } from "../../src/cli/preflight.js";
import { readRealEvalEnv } from "../../src/config/real-env.js";
import {
  RealRuntimeError,
  preflightRealEval,
  type RealRuntimeErrorCode,
} from "../../src/runner/real-runner.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const FIXTURES_DIR = path.join(REPO_ROOT, "evals", "fixtures");
const FIXTURE_HOLDOUT_PATH = path.join(FIXTURES_DIR, "holdout", "holdout.json");
const FIXTURE_HOLDOUT_MANIFEST_PATH = path.join(FIXTURES_DIR, "holdout", "holdout.manifest.json");
const REAL_REPORTS_DIR = path.join(REPO_ROOT, "evals", "reports");
const SEALED_PATH = path.join(REPO_ROOT, ".sealed");
const DEFAULT_MODEL = GENERATION_DEFAULTS.llmModel;
const API_KEY = ["preflight", "api", "key", "sentinel"].join("-");
const DB_PASSWORD = ["preflight", "db", "password", "sentinel"].join("-");
const DB_URL = `postgresql://eval_user:${DB_PASSWORD}@db.example.test/eval`;
const DECOY_URL = "postgresql://decoy_user:decoy_password@decoy.example.test/decoy";

const tempDirs: string[] = [];

function makeTempDir(prefix = "brief-a-tickets-evals-preflight-"): string {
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

function defaultEnv(overrides: Readonly<Record<string, string | undefined>> = {}) {
  return {
    EVAL_DATABASE_URL: DB_URL,
    OPENROUTER_API_KEY_EVALS: API_KEY,
    ...overrides,
  };
}

function makeOptions(options: Partial<PreflightCliOptions> = {}): {
  readonly options: PreflightCliOptions;
  readonly stdout: ReturnType<typeof createCapture>;
  readonly stderr: ReturnType<typeof createCapture>;
} {
  const stdout = createCapture();
  const stderr = createCapture();
  return {
    stdout,
    stderr,
    options: {
      env: defaultEnv(),
      repoRoot: REPO_ROOT,
      stdout: stdout.write,
      stderr: stderr.write,
      localModelVerifier: async () => undefined,
      ...options,
    },
  };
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

function writeManifestCountCase(): {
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
    `${JSON.stringify({ count: 2, sha256: sha256Hex(bytes) }, null, 2)}\n`,
    "utf8",
  );
  return { holdoutPath, manifestPath };
}

function expectRuntimeError(error: unknown, code: RealRuntimeErrorCode): RealRuntimeError {
  expect(error).toBeInstanceOf(RealRuntimeError);
  if (!(error instanceof RealRuntimeError)) {
    throw error;
  }
  expect(error.code).toBe(code);
  expect(error.cause).toBeUndefined();
  return error;
}

describe("evals:preflight CLI", () => {
  it("accepts a valid fixture holdout with the manifest seam without side effects or leaks", async () => {
    const holdoutBytesBefore = readFileSync(FIXTURE_HOLDOUT_PATH);
    const manifestBytesBefore = readFileSync(FIXTURE_HOLDOUT_MANIFEST_PATH);
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);
    const { options, stdout, stderr } = makeOptions({
      argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
      manifestPath: FIXTURE_HOLDOUT_MANIFEST_PATH,
    });

    const result = await runPreflightCli(options);

    expect(result.exitCode).toBe(0);
    expect(stdout.text()).toBe("evals:preflight ok set=holdout tasks=6 labelled=3 injection=3\n");
    expect(stderr.text()).toBe("");
    expect(readFileSync(FIXTURE_HOLDOUT_PATH).equals(holdoutBytesBefore)).toBe(true);
    expect(readFileSync(FIXTURE_HOLDOUT_MANIFEST_PATH).equals(manifestBytesBefore)).toBe(true);
    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);

    const fixtureDocument = JSON.parse(holdoutBytesBefore.toString("utf8")) as {
      readonly briefs: readonly {
        readonly id: string;
        readonly title: string;
        readonly brief: string;
        readonly decisions: readonly { readonly id: string }[];
      }[];
    };
    const forbidden = [
      DB_URL,
      DB_PASSWORD,
      API_KEY,
      ...fixtureDocument.briefs.flatMap((brief) => [
        brief.id,
        brief.title,
        brief.brief,
        ...brief.decisions.map((decision) => decision.id),
      ]),
    ];
    for (const text of [stdout.text(), stderr.text(), JSON.stringify(result)]) {
      for (const value of forbidden) {
        expect(text).not.toContain(value);
      }
    }
  });

  it("accepts the dev set with an injected local model verifier and no DB or provider dependencies", async () => {
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);
    const { options, stdout, stderr } = makeOptions({
      argv: ["--set", "dev", "--max-budget-usd", "1.00"],
    });

    const result = await runPreflightCli(options);

    expect(result.exitCode).toBe(0);
    expect(stdout.text()).toBe("evals:preflight ok set=dev tasks=13 labelled=10 injection=3\n");
    expect(stderr.text()).toBe("");
    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
    for (const text of [stdout.text(), stderr.text()]) {
      expect(text).not.toContain(DB_URL);
      expect(text).not.toContain(DB_PASSWORD);
      expect(text).not.toContain(API_KEY);
    }
  });

  it("fails closed on invalid args and env before any effect with sanitized lines", async () => {
    const sentinel = ["preflight", "arg", "sentinel"].join("-");
    const cases: readonly {
      readonly label: string;
      readonly argv: readonly string[];
      readonly env: Readonly<Record<string, string | undefined>>;
      readonly code: string;
      readonly forbidden: readonly string[];
    }[] = [
      {
        label: "missing set",
        argv: ["--max-budget-usd", "1.00"],
        env: defaultEnv(),
        code: "missing_required_flag",
        forbidden: [DB_URL, DB_PASSWORD, API_KEY],
      },
      {
        label: "invalid set",
        argv: ["--set", sentinel, "--max-budget-usd", "1.00"],
        env: defaultEnv(),
        code: "invalid_set",
        forbidden: [sentinel, DB_URL, DB_PASSWORD, API_KEY],
      },
      {
        label: "unknown flag",
        argv: ["--set", "dev", `--unknown-${sentinel}`, "x"],
        env: defaultEnv(),
        code: "unknown_flag",
        forbidden: [sentinel, DB_URL, DB_PASSWORD, API_KEY],
      },
      {
        label: "skip-local-model as flag value",
        argv: ["--set", "--skip-local-model", "dev", "--max-budget-usd", "1.00"],
        env: defaultEnv(),
        code: "missing_flag_value",
        forbidden: ["--skip-local-model", DB_URL, DB_PASSWORD, API_KEY],
      },
      {
        label: "missing eval database url",
        argv: ["--set", "dev", "--max-budget-usd", "1.00"],
        env: { DATABASE_URL: DECOY_URL, DIRECT_URL: DECOY_URL, OPENROUTER_API_KEY_EVALS: API_KEY },
        code: "database_url_missing",
        forbidden: [DECOY_URL, API_KEY],
      },
      {
        label: "invalid eval database url",
        argv: ["--set", "dev", "--max-budget-usd", "1.00"],
        env: defaultEnv({ EVAL_DATABASE_URL: `not-a-url-${sentinel}` }),
        code: "database_url_invalid",
        forbidden: [sentinel, DB_URL, API_KEY],
      },
      {
        label: "missing api key",
        argv: ["--set", "dev", "--max-budget-usd", "1.00"],
        env: { EVAL_DATABASE_URL: DB_URL },
        code: "api_key_missing",
        forbidden: [DB_URL, DB_PASSWORD],
      },
      {
        label: "invalid reasoning max tokens",
        argv: ["--set", "dev", "--max-budget-usd", "1.00"],
        env: defaultEnv({ EVAL_LLM_REASONING_MAX_TOKENS: sentinel }),
        code: "reasoning_max_tokens_invalid",
        forbidden: [sentinel, DB_URL, DB_PASSWORD, API_KEY],
      },
      {
        label: "missing paid prices",
        argv: ["--set", "dev", "--model", "test/paid-model", "--max-budget-usd", "1.00"],
        env: defaultEnv(),
        code: "pricing_missing",
        forbidden: [DB_URL, DB_PASSWORD, API_KEY],
      },
    ];

    for (const testCase of cases) {
      const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
      const sealedBefore = existsSync(SEALED_PATH);
      const { options, stdout, stderr } = makeOptions({
        argv: testCase.argv,
        env: testCase.env,
      });

      const result = await runPreflightCli(options);

      expect(testCase.label).toBeTruthy();
      expect(result.exitCode).toBe(1);
      expect(stdout.text()).toBe("");
      expect(stderr.text()).toMatch(/^evals:preflight error \[[a-z_]+\]: .+\n$/);
      expect(stderr.text()).toContain(`[${testCase.code}]`);
      expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
      expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
      for (const value of testCase.forbidden) {
        expect(stderr.text()).not.toContain(value);
        expect(stdout.text()).not.toContain(value);
      }
      expect(stderr.text()).not.toMatch(/ENOENT|EACCES|\/tmp|\/home|sentinel/);
    }
  });

  it("fails closed on missing, wrong count, wrong hash, schema and duplicate label holdouts", async () => {
    const absentDir = makeTempDir(makeSentinel("missing"));
    const cases: readonly {
      readonly label: string;
      readonly holdoutPath: string;
      readonly manifestPath: string;
    }[] = [
      {
        label: "missing",
        holdoutPath: path.join(absentDir, "absent.json"),
        manifestPath: FIXTURE_HOLDOUT_MANIFEST_PATH,
      },
      {
        label: "manifest wrong count",
        ...writeManifestCountCase(),
      },
      {
        label: "wrong hash",
        ...writeMismatchedHashCase(),
      },
      {
        label: "wrong brief count",
        ...writeHoldoutCase((document) => {
          document.briefs = (document.briefs as unknown[]).slice(0, 2);
        }),
      },
      {
        label: "schema extra field",
        ...writeHoldoutCase((document) => {
          document.extra = true;
        }),
      },
      {
        label: "empty labels",
        ...writeHoldoutCase((document) => {
          const briefs = document.briefs as Array<Record<string, unknown>>;
          const firstBrief = briefs[0];
          if (firstBrief !== undefined) {
            firstBrief.decisions = [];
          }
        }),
      },
      {
        label: "whitespace title",
        ...writeHoldoutCase((document) => {
          const briefs = document.briefs as Array<Record<string, unknown>>;
          if (briefs[0] !== undefined) {
            briefs[0].title = " \t ";
          }
        }),
      },
      {
        label: "whitespace decision label",
        ...writeHoldoutCase((document) => {
          const briefs = document.briefs as Array<{
            readonly decisions: Array<Record<string, unknown>>;
          }>;
          const firstDecision = briefs[0]?.decisions[0];
          if (firstDecision !== undefined) {
            firstDecision.description = " \n ";
            firstDecision.matchTerms = [" \t "];
          }
        }),
      },
      {
        label: "duplicate brief id",
        ...writeHoldoutCase((document) => {
          const briefs = document.briefs as Array<Record<string, unknown>>;
          const duplicate = briefs[1];
          const firstBrief = briefs[0];
          if (duplicate !== undefined && firstBrief !== undefined) {
            duplicate.id = String(firstBrief.id);
          }
        }),
      },
      {
        label: "duplicate decision id",
        ...writeHoldoutCase((document) => {
          const briefs = document.briefs as Array<{
            readonly decisions: Array<Record<string, unknown>>;
          }>;
          const firstBrief = briefs[0];
          const secondDecision = firstBrief?.decisions[1];
          const firstDecision = firstBrief?.decisions[0];
          if (
            firstBrief !== undefined &&
            secondDecision !== undefined &&
            firstDecision !== undefined
          ) {
            secondDecision.id = String(firstDecision.id);
          }
        }),
      },
    ];

    for (const testCase of cases) {
      const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
      const sealedBefore = existsSync(SEALED_PATH);
      const { options, stdout, stderr } = makeOptions({
        argv: ["--set", "holdout", "--holdout", testCase.holdoutPath, "--max-budget-usd", "1.00"],
        manifestPath: testCase.manifestPath,
      });

      const result = await runPreflightCli(options);

      expect(testCase.label).toBeTruthy();
      expect(result.exitCode).toBe(1);
      expect(stdout.text()).toBe("");
      expect(stderr.text()).toBe(
        "evals:preflight error [holdout_invalid]: Holdout preflight failed\n",
      );
      expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
      expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
      expect(stderr.text()).not.toContain(testCase.holdoutPath);
      expect(stderr.text()).not.toContain(testCase.manifestPath);
      expect(stderr.text()).not.toContain("sentinel");
    }
  });

  it("fails closed on missing datasets in an overridden repo root and on closed holdout", async () => {
    const emptyRoot = makeTempDir();
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);
    const dev = makeOptions({
      argv: ["--set", "dev", "--max-budget-usd", "1.00"],
      repoRoot: emptyRoot,
    });
    const devResult = await runPreflightCli(dev.options);
    expect(devResult.exitCode).toBe(1);
    expect(dev.stderr.text()).toBe(
      "evals:preflight error [dataset_invalid]: Evaluation dataset preflight failed\n",
    );

    const holdout = makeOptions({
      argv: ["--set", "holdout", "--holdout", FIXTURE_HOLDOUT_PATH, "--max-budget-usd", "1.00"],
      manifestPath: FIXTURE_HOLDOUT_MANIFEST_PATH,
      repoRoot: emptyRoot,
    });
    const holdoutResult = await runPreflightCli(holdout.options);
    expect(holdoutResult.exitCode).toBe(1);
    expect(holdout.stderr.text()).toBe(
      "evals:preflight error [dataset_invalid]: Evaluation dataset preflight failed\n",
    );

    const absentHoldoutDir = makeTempDir();
    const sealedHoldout = makeOptions({
      argv: [
        "--set",
        "holdout",
        "--holdout",
        path.join(absentHoldoutDir, "holdout.json"),
        "--max-budget-usd",
        "1.00",
      ],
      manifestPath: path.join(absentHoldoutDir, "holdout.manifest.json"),
      repoRoot: REPO_ROOT,
    });
    const sealedResult = await runPreflightCli(sealedHoldout.options);
    expect(sealedResult.exitCode).toBe(1);
    expect(sealedHoldout.stderr.text()).toBe(
      "evals:preflight error [holdout_invalid]: Holdout preflight failed\n",
    );
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(listIfExists(emptyRoot)).toEqual([]);
  });

  it("makes no network calls on valid or invalid preflight runs", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("unexpected fetch");
    }) as typeof fetch;
    try {
      const dev = makeOptions({ argv: ["--set", "dev", "--max-budget-usd", "1.00"] });
      expect((await runPreflightCli(dev.options)).exitCode).toBe(0);

      const absentHoldout = path.join(makeTempDir(), "absent.json");
      const holdout = makeOptions({
        argv: ["--set", "holdout", "--holdout", absentHoldout, "--max-budget-usd", "1.00"],
      });
      expect((await runPreflightCli(holdout.options)).exitCode).toBe(1);

      const invalidEnv = makeOptions({
        argv: ["--set", "dev", "--max-budget-usd", "1.00"],
        env: {},
      });
      expect((await runPreflightCli(invalidEnv.options)).exitCode).toBe(1);
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("invokes the local model verifier and maps failures to a sanitized preflight error", async () => {
    const sentinel = makeSentinel("verifier-secret");
    let verifierCalls = 0;
    const realReportsBefore = listIfExists(REAL_REPORTS_DIR);
    const sealedBefore = existsSync(SEALED_PATH);
    const { options, stdout, stderr } = makeOptions({
      argv: ["--set", "dev", "--max-budget-usd", "1.00"],
      localModelVerifier: async () => {
        verifierCalls += 1;
        throw new Error(`local model failed ${sentinel}`);
      },
    });

    const result = await runPreflightCli(options);

    expect(result.exitCode).toBe(1);
    expect(verifierCalls).toBe(1);
    expect(stdout.text()).toBe("");
    expect(stderr.text()).toBe(
      "evals:preflight error [local_model_preflight_failed]: Local embedding model preflight failed\n",
    );
    expect(stderr.text()).not.toContain(sentinel);
    expect(stderr.text()).not.toContain(DB_URL);
    expect(stderr.text()).not.toContain(DB_PASSWORD);
    expect(stderr.text()).not.toContain(API_KEY);
    expect(listIfExists(REAL_REPORTS_DIR)).toEqual(realReportsBefore);
    expect(existsSync(SEALED_PATH)).toBe(sealedBefore);
  });

  it("skips local model verification with the strict --skip-local-model flag and rejects duplicates", async () => {
    let verifierCalls = 0;
    const skipped = makeOptions({
      argv: ["--skip-local-model", "--set", "dev", "--max-budget-usd", "1.00"],
      localModelVerifier: async () => {
        verifierCalls += 1;
        throw new Error("must not run");
      },
    });

    const skippedResult = await runPreflightCli(skipped.options);
    expect(skippedResult.exitCode).toBe(0);
    expect(verifierCalls).toBe(0);
    expect(skipped.stdout.text()).toBe(
      "evals:preflight ok set=dev tasks=13 labelled=10 injection=3\n",
    );
    expect(skipped.stderr.text()).toBe("");

    const duplicate = makeOptions({
      argv: [
        "--skip-local-model",
        "--skip-local-model",
        "--set",
        "dev",
        "--max-budget-usd",
        "1.00",
      ],
    });
    const duplicateResult = await runPreflightCli(duplicate.options);
    expect(duplicateResult.exitCode).toBe(1);
    expect(duplicate.stdout.text()).toBe("");
    expect(duplicate.stderr.text()).toBe(
      "evals:preflight error [duplicate_flag]: Duplicate CLI flag\n",
    );
  });

  it("declares the evals:preflight root script, preflight package script and knip entry", () => {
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

    expect(evalPackage.scripts?.preflight).toBe("node dist/cli/preflight.js");
    expect(rootPackage.scripts?.["evals:preflight"]).toBe(
      "npm run preflight -w @brief-a-tickets/evals --",
    );
    expect(rootPackage.scripts?.preflight).toBeUndefined();
    expect(knip.workspaces?.evals?.entry).toContain("src/cli/preflight.ts");
  });
});

describe("preflightRealEval", () => {
  function makeArgs(argv: readonly string[]) {
    return parseRealArgs(argv, {
      chunkSize: GENERATION_DEFAULTS.chunkSize,
      topK: GENERATION_DEFAULTS.topK,
      model: GENERATION_DEFAULTS.llmModel,
    });
  }

  it("validates args and pricing model before loading datasets", async () => {
    const sentinel = makeSentinel("pricing");
    const args = makeArgs([
      "--set",
      "dev",
      "--model",
      "test/model-a:free",
      "--max-budget-usd",
      "1.00",
    ]);
    const env = readRealEvalEnv({
      model: "test/model-b:free",
      env: defaultEnv(),
    });

    let caught: unknown;
    try {
      await preflightRealEval({
        args,
        env,
        repoRoot: path.join(makeTempDir(), sentinel),
      });
    } catch (error) {
      caught = error;
    }
    const runtimeError = expectRuntimeError(caught, "pricing_model_mismatch");
    expect(runtimeError.message).not.toContain(sentinel);

    const invalidArgs = { ...args, set: "invalid" } as unknown as typeof args;
    let invalidCaught: unknown;
    try {
      await preflightRealEval({ args: invalidArgs, env, repoRoot: REPO_ROOT });
    } catch (error) {
      invalidCaught = error;
    }
    expectRuntimeError(invalidCaught, "invalid_arguments");
  });

  it("loads dev and fixture holdout tasks with sanitized counts only", async () => {
    const freeArgs = makeArgs(["--set", "dev", "--max-budget-usd", "1.00"]);
    const env = readRealEvalEnv({ model: DEFAULT_MODEL, env: defaultEnv() });
    const localModelVerifier = async (): Promise<void> => undefined;

    const dev = await preflightRealEval({
      args: freeArgs,
      env,
      repoRoot: REPO_ROOT,
      localModelVerifier,
    });
    expect(dev).toEqual({
      set: "dev",
      taskCount: 13,
      labelledCount: 10,
      injectionCount: 3,
    });

    const holdoutArgs = makeArgs([
      "--set",
      "holdout",
      "--holdout",
      FIXTURE_HOLDOUT_PATH,
      "--max-budget-usd",
      "1.00",
    ]);
    const holdout = await preflightRealEval({
      args: holdoutArgs,
      env,
      repoRoot: REPO_ROOT,
      holdoutManifestPath: FIXTURE_HOLDOUT_MANIFEST_PATH,
      localModelVerifier,
    });
    expect(holdout).toEqual({
      set: "holdout",
      taskCount: 6,
      labelledCount: 3,
      injectionCount: 3,
    });
  });

  it("requires the local model verifier unless skipLocalModel is explicitly true", async () => {
    const freeArgs = makeArgs(["--set", "dev", "--max-budget-usd", "1.00"]);
    const env = readRealEvalEnv({ model: DEFAULT_MODEL, env: defaultEnv() });

    for (const deps of [
      { args: freeArgs, env, repoRoot: REPO_ROOT },
      { args: freeArgs, env, repoRoot: REPO_ROOT, skipLocalModel: false },
    ]) {
      let caught: unknown;
      try {
        await preflightRealEval(deps);
      } catch (error) {
        caught = error;
      }
      expectRuntimeError(caught, "runtime_dependency_missing");
    }

    let verifierCalls = 0;
    const skipped = await preflightRealEval({
      args: freeArgs,
      env,
      repoRoot: REPO_ROOT,
      skipLocalModel: true,
      localModelVerifier: async () => {
        verifierCalls += 1;
      },
    });
    expect(verifierCalls).toBe(0);
    expect(skipped).toEqual({
      set: "dev",
      taskCount: 13,
      labelledCount: 10,
      injectionCount: 3,
    });
  });

  it("validates args, pricing, datasets and holdout before invoking the local model verifier", async () => {
    const sentinel = makeSentinel("order-verifier");
    const freeArgs = makeArgs(["--set", "dev", "--max-budget-usd", "1.00"]);
    const env = readRealEvalEnv({ model: DEFAULT_MODEL, env: defaultEnv() });
    let verifierCalls = 0;
    const verifier = async (): Promise<void> => {
      verifierCalls += 1;
      throw new Error(`verifier failed ${sentinel}`);
    };

    const badArgs = { ...freeArgs, set: "invalid" } as unknown as typeof freeArgs;
    let invalidArgsError: unknown;
    try {
      await preflightRealEval({
        args: badArgs,
        env,
        repoRoot: REPO_ROOT,
        localModelVerifier: verifier,
      });
    } catch (error) {
      invalidArgsError = error;
    }
    expectRuntimeError(invalidArgsError, "invalid_arguments");
    expect(verifierCalls).toBe(0);

    const mismatchEnv = readRealEvalEnv({ model: "test/other-model:free", env: defaultEnv() });
    let pricingError: unknown;
    try {
      await preflightRealEval({
        args: freeArgs,
        env: mismatchEnv,
        repoRoot: REPO_ROOT,
        localModelVerifier: verifier,
      });
    } catch (error) {
      pricingError = error;
    }
    expectRuntimeError(pricingError, "pricing_model_mismatch");
    expect(verifierCalls).toBe(0);

    let datasetError: unknown;
    try {
      await preflightRealEval({
        args: freeArgs,
        env,
        repoRoot: path.join(makeTempDir(), sentinel),
        localModelVerifier: verifier,
      });
    } catch (error) {
      datasetError = error;
    }
    expectRuntimeError(datasetError, "dataset_invalid");
    expect(verifierCalls).toBe(0);

    const holdoutArgs = makeArgs([
      "--set",
      "holdout",
      "--holdout",
      path.join(makeTempDir(), sentinel),
      "--max-budget-usd",
      "1.00",
    ]);
    let holdoutError: unknown;
    try {
      await preflightRealEval({
        args: holdoutArgs,
        env,
        repoRoot: REPO_ROOT,
        holdoutManifestPath: FIXTURE_HOLDOUT_MANIFEST_PATH,
        localModelVerifier: verifier,
      });
    } catch (error) {
      holdoutError = error;
    }
    expectRuntimeError(holdoutError, "holdout_invalid");
    expect(verifierCalls).toBe(0);

    let verifierError: unknown;
    try {
      await preflightRealEval({
        args: freeArgs,
        env,
        repoRoot: REPO_ROOT,
        localModelVerifier: verifier,
      });
    } catch (error) {
      verifierError = error;
    }
    const runtimeError = expectRuntimeError(verifierError, "local_model_preflight_failed");
    expect(verifierCalls).toBe(1);
    expect(runtimeError.message).not.toContain(sentinel);
  });
});

function makeSentinel(label: string): string {
  return ["preflight", label, "7d3c"].join("_");
}
