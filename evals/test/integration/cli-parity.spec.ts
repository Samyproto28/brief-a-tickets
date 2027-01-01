import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runPreflightCli } from "../../src/cli/preflight.js";
import { runRealCli } from "../../src/cli/real.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const API_KEY = ["cli", "parity", "api-key"].join("-");
const DB_PASSWORD = ["cli", "parity", "db-password"].join("-");
const DB_URL = `postgresql://eval_user:${DB_PASSWORD}@db.example.test/eval`;
const SENTINEL = ["cli", "parity", "sentinel", "7d3c"].join("_");

const DEFAULT_ENV = {
  EVAL_DATABASE_URL: DB_URL,
  OPENROUTER_API_KEY_EVALS: API_KEY,
};

interface ParityCase {
  readonly label: string;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly code: string;
  readonly forbidden: readonly string[];
}

const CASES: readonly ParityCase[] = [
  {
    label: "missing set",
    argv: ["--max-budget-usd", "1.00"],
    env: DEFAULT_ENV,
    code: "missing_required_flag",
    forbidden: [DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "invalid set",
    argv: ["--set", SENTINEL, "--max-budget-usd", "1.00"],
    env: DEFAULT_ENV,
    code: "invalid_set",
    forbidden: [SENTINEL, DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "unknown flag",
    argv: ["--set", "dev", "--max-budget-usd", "1.00", `--unknown-${SENTINEL}`, "x"],
    env: DEFAULT_ENV,
    code: "unknown_flag",
    forbidden: [SENTINEL, DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "duplicate flag",
    argv: ["--set", "dev", "--set", "dev", "--max-budget-usd", "1.00"],
    env: DEFAULT_ENV,
    code: "duplicate_flag",
    forbidden: [DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "missing flag value",
    argv: ["--set"],
    env: DEFAULT_ENV,
    code: "missing_flag_value",
    forbidden: [DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "unexpected positional",
    argv: ["--set", "dev", "--max-budget-usd", "1.00", SENTINEL],
    env: DEFAULT_ENV,
    code: "unexpected_positional",
    forbidden: [SENTINEL, DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "invalid chunk size",
    argv: ["--set", "dev", "--chunk-size", SENTINEL, "--max-budget-usd", "1.00"],
    env: DEFAULT_ENV,
    code: "invalid_chunk_size",
    forbidden: [SENTINEL, DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "invalid top k",
    argv: ["--set", "dev", "--top-k", SENTINEL, "--max-budget-usd", "1.00"],
    env: DEFAULT_ENV,
    code: "invalid_top_k",
    forbidden: [SENTINEL, DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "invalid model",
    argv: ["--set", "dev", "--model", "openrouter/auto", "--max-budget-usd", "1.00"],
    env: DEFAULT_ENV,
    code: "invalid_model",
    forbidden: [DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "invalid budget",
    argv: ["--set", "dev", "--max-budget-usd", SENTINEL],
    env: DEFAULT_ENV,
    code: "invalid_max_budget_usd",
    forbidden: [SENTINEL, DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "missing eval database url",
    argv: ["--set", "dev", "--max-budget-usd", "1.00"],
    env: { OPENROUTER_API_KEY_EVALS: API_KEY },
    code: "database_url_missing",
    forbidden: [DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "invalid eval database url",
    argv: ["--set", "dev", "--max-budget-usd", "1.00"],
    env: { ...DEFAULT_ENV, EVAL_DATABASE_URL: `not-a-url-${SENTINEL}` },
    code: "database_url_invalid",
    forbidden: [SENTINEL, DB_URL, DB_PASSWORD, API_KEY],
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
    env: { ...DEFAULT_ENV, EVAL_LLM_REASONING_MAX_TOKENS: SENTINEL },
    code: "reasoning_max_tokens_invalid",
    forbidden: [SENTINEL, DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "missing paid prices",
    argv: ["--set", "dev", "--model", "test/paid-model", "--max-budget-usd", "1.00"],
    env: DEFAULT_ENV,
    code: "pricing_missing",
    forbidden: [DB_URL, DB_PASSWORD, API_KEY],
  },
  {
    label: "invalid paid prices",
    argv: ["--set", "dev", "--model", "test/paid-model", "--max-budget-usd", "1.00"],
    env: {
      ...DEFAULT_ENV,
      EVAL_LLM_PRICE_INPUT_PER_MTOK: SENTINEL,
      EVAL_LLM_PRICE_OUTPUT_PER_MTOK: "1",
    },
    code: "pricing_invalid",
    forbidden: [SENTINEL, DB_URL, DB_PASSWORD, API_KEY],
  },
];

function capture(): { readonly write: (text: string) => void; readonly text: () => string } {
  const chunks: string[] = [];
  return {
    write: (text: string) => {
      chunks.push(text);
    },
    text: () => chunks.join(""),
  };
}

function normalizeLabel(line: string): string {
  return line.replace(/^evals:(?:real|preflight) /, "evals ");
}

describe("evals:real and evals:preflight CLI error parity", () => {
  it("reports identical sanitized error lines and exit codes for invalid args and env", async () => {
    for (const testCase of CASES) {
      let verifierCalls = 0;
      let realDependencyCalls = 0;
      const realStdout = capture();
      const realStderr = capture();
      const realResult = await runRealCli({
        argv: testCase.argv,
        env: testCase.env,
        repoRoot: REPO_ROOT,
        stdout: realStdout.write,
        stderr: realStderr.write,
        localModelVerifier: async () => {
          verifierCalls += 1;
        },
        repositoryHandleFactory: () => {
          realDependencyCalls += 1;
          throw new Error("must not initialize repository");
        },
        embeddingsFactory: () => {
          realDependencyCalls += 1;
          throw new Error("must not initialize embeddings");
        },
        llmProviderFactory: () => {
          realDependencyCalls += 1;
          throw new Error("must not initialize llm");
        },
      });

      const preflightStdout = capture();
      const preflightStderr = capture();
      const preflightResult = await runPreflightCli({
        argv: testCase.argv,
        env: testCase.env,
        repoRoot: REPO_ROOT,
        stdout: preflightStdout.write,
        stderr: preflightStderr.write,
        localModelVerifier: async () => {
          verifierCalls += 1;
        },
      });

      expect(testCase.label).toBeTruthy();
      expect(realResult.exitCode).toBe(1);
      expect(preflightResult.exitCode).toBe(1);
      expect(realStdout.text()).toBe("");
      expect(preflightStdout.text()).toBe("");
      expect(verifierCalls).toBe(0);
      expect(realDependencyCalls).toBe(0);

      const realLine = realStderr.text();
      const preflightLine = preflightStderr.text();
      expect(realLine.match(/^evals:real error \[[a-z_]+\]: .+\n$/)).not.toBeNull();
      expect(preflightLine.match(/^evals:preflight error \[[a-z_]+\]: .+\n$/)).not.toBeNull();
      expect(normalizeLabel(realLine)).toBe(normalizeLabel(preflightLine));
      expect(realLine).toContain(`[${testCase.code}]`);
      expect(preflightLine).toContain(`[${testCase.code}]`);
      expect(realLine.trimEnd().split("\n")).toHaveLength(1);
      expect(preflightLine.trimEnd().split("\n")).toHaveLength(1);
      for (const value of testCase.forbidden) {
        expect(realLine).not.toContain(value);
        expect(preflightLine).not.toContain(value);
      }
      expect(realLine).not.toMatch(/ENOENT|EACCES|\/tmp|\/home|sentinel/);
      expect(preflightLine).not.toMatch(/ENOENT|EACCES|\/tmp|\/home|sentinel/);
    }
  });

  it("rejects --skip-local-model on evals:real with the same sanitized error format", async () => {
    const stdout = capture();
    const stderr = capture();
    const result = await runRealCli({
      argv: ["--skip-local-model", "--set", "dev", "--max-budget-usd", "1.00"],
      env: DEFAULT_ENV,
      repoRoot: REPO_ROOT,
      stdout: stdout.write,
      stderr: stderr.write,
    });

    expect(result.exitCode).toBe(1);
    expect(stdout.text()).toBe("");
    expect(stderr.text()).toBe("evals:real error [unknown_flag]: Unknown or malformed CLI flag\n");
  });
});
