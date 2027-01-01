import { describe, expect, it } from "vitest";
import {
  RealArgsError,
  deriveChunkOverlap,
  parsePreflightArgs,
  parseRealArgs,
  type RealArgsDefaults,
  type RealArgsErrorCode,
} from "../../src/cli/args.js";

const DEFAULTS: RealArgsDefaults = {
  chunkSize: 300,
  topK: 3,
  model: "test/default-model:free",
};

function expectArgsError(
  argv: readonly string[],
  code: RealArgsErrorCode,
  defaults: RealArgsDefaults = DEFAULTS,
): RealArgsError {
  try {
    parseRealArgs(argv, defaults);
  } catch (error) {
    expect(error).toBeInstanceOf(RealArgsError);
    if (!(error instanceof RealArgsError)) {
      throw error;
    }
    expect(error.name).toBe("RealArgsError");
    expect(error.code).toBe(code);
    expect(error.message.length).toBeGreaterThan(0);
    expect(error.cause).toBeUndefined();
    return error;
  }
  throw new Error("Expected real args parsing to fail");
}

describe("parseRealArgs", () => {
  it("parses required flags with defaults and canonical budget", () => {
    const parsed = parseRealArgs(["--set", "dev", "--max-budget-usd", "1.00"], DEFAULTS);

    expect(parsed).toEqual({
      set: "dev",
      holdoutPath: undefined,
      chunkSize: 300,
      topK: 3,
      model: "test/default-model:free",
      maxBudgetUsd: "1.000000000",
    });
  });

  it("parses all exact flags for holdout with overrides, model variant and canonical decimal", () => {
    const parsed = parseRealArgs(
      [
        "--set",
        "holdout",
        "--holdout",
        "evals/fixtures/holdout/holdout.json",
        "--chunk-size",
        "800",
        "--top-k",
        "8",
        "--model",
        "provider/model.v1-beta_2:variant-1",
        "--max-budget-usd",
        "2.5",
      ],
      DEFAULTS,
    );

    expect(parsed).toEqual({
      set: "holdout",
      holdoutPath: "evals/fixtures/holdout/holdout.json",
      chunkSize: 800,
      topK: 8,
      model: "provider/model.v1-beta_2:variant-1",
      maxBudgetUsd: "2.500000000",
    });
  });

  it("canonicalizes every accepted decimal budget without changing its nano-USD value", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["0.000000001", "0.000000001"],
      ["0.123456789", "0.123456789"],
      ["1", "1.000000000"],
      ["1.50", "1.500000000"],
      ["12.345678901", "12.345678901"],
    ];

    for (const [input, expected] of cases) {
      const parsed = parseRealArgs(["--set", "dev", "--max-budget-usd", input], DEFAULTS);
      expect(parsed.maxBudgetUsd).toBe(expected);
    }
  });

  it("accepts a fixed provider/model with and without variant and rejects the auto alias", () => {
    for (const model of [
      "google/gemma-4-26b-a4b-it:free",
      "anthropic/claude-3.5-sonnet:beta",
      "test/model",
      "test/model_v2.1",
    ]) {
      const parsed = parseRealArgs(
        ["--set", "dev", "--model", model, "--max-budget-usd", "1"],
        DEFAULTS,
      );
      expect(parsed.model).toBe(model);
    }

    for (const model of [
      "gpt-4o",
      "/model",
      "provider/",
      "provider/model/name",
      "provider//model",
      "provider/model name",
      " provider/model",
      "provider/model ",
      "provider/mod\tel",
      "provider/model\n",
      "provider/*",
      "*/model",
      "provider/model*",
      "openrouter/auto",
      "openrouter/auto:free",
      "OPENROUTER/AUTO",
      "vendor/auto",
      "provider/model:",
      "provider/:free",
      "provider/model:free:extra",
      "provider/model@2026",
      "provider:tag/model",
    ]) {
      expectArgsError(["--set", "dev", "--model", model, "--max-budget-usd", "1"], "invalid_model");
    }
  });

  it("rejects unknown, malformed, duplicate, positional and value-less flags", () => {
    const cases: readonly (readonly [readonly string[], RealArgsErrorCode])[] = [
      [[], "missing_required_flag"],
      [["--max-budget-usd", "1"], "missing_required_flag"],
      [["--set", "dev"], "missing_required_flag"],
      [["--set", "dev", "--max-budget-usd", "1", "--verbose"], "unknown_flag"],
      [["--skip-local-model", "--set", "dev", "--max-budget-usd", "1"], "unknown_flag"],
      [["--set=dev", "--max-budget-usd", "1"], "unknown_flag"],
      [["--set", "dev", "--max-budget-usd=1"], "unknown_flag"],
      [["--set", "dev", "--max-budget-usd", "1", "extra"], "unexpected_positional"],
      [["dev", "--max-budget-usd", "1"], "unexpected_positional"],
      [["-x"], "unknown_flag"],
      [["--"], "unknown_flag"],
      [["--set", "dev", "--max-budget-usd", "1", "--set", "dev"], "duplicate_flag"],
      [
        ["--set", "dev", "--chunk-size", "500", "--chunk-size", "600", "--max-budget-usd", "1"],
        "duplicate_flag",
      ],
      [["--set", "dev", "--top-k", "5", "--top-k", "6", "--max-budget-usd", "1"], "duplicate_flag"],
      [
        ["--set", "dev", "--model", "a/b", "--model", "c/d", "--max-budget-usd", "1"],
        "duplicate_flag",
      ],
      [["--set", "dev", "--max-budget-usd", "1", "--max-budget-usd", "2"], "duplicate_flag"],
      [["--set"], "missing_flag_value"],
      [["--set", "--max-budget-usd", "1"], "missing_flag_value"],
      [["--set", "dev", "--max-budget-usd"], "missing_flag_value"],
      [["--set", "dev", "--chunk-size"], "missing_flag_value"],
      [["--set", "dev", "--max-budget-usd", "1", "--top-k"], "missing_flag_value"],
      [["--set", "dev", "--max-budget-usd", "1", "--model"], "missing_flag_value"],
      [["--set", "holdout", "--holdout", "--max-budget-usd", "1"], "missing_flag_value"],
    ];

    for (const [argv, code] of cases) {
      expectArgsError(argv, code);
    }
  });

  it("rejects invalid sets and holdout combinations", () => {
    for (const set of ["staging", "DEV", "Holdout", "", "dev extra"]) {
      expectArgsError(["--set", set, "--max-budget-usd", "1"], "invalid_set");
    }

    expectArgsError(["--set", "holdout", "--max-budget-usd", "1"], "holdout_required");
    expectArgsError(
      ["--set", "dev", "--holdout", "evals/fixtures/holdout/holdout.json", "--max-budget-usd", "1"],
      "holdout_not_allowed",
    );
    for (const path of ["", "   ", "bad\npath", "bad\0path"]) {
      expectArgsError(
        ["--set", "holdout", "--holdout", path, "--max-budget-usd", "1"],
        "invalid_holdout_path",
      );
    }
  });

  it("rejects non-positive, non-integer, unsafe or spaced chunk-size and top-k values", () => {
    const invalidValues = [
      "0",
      "-1",
      "+1",
      "1.5",
      "abc",
      "",
      " 5",
      "5 ",
      "1e2",
      "0x10",
      "1_000",
      "9007199254740992",
    ];

    for (const invalid of invalidValues) {
      expectArgsError(
        ["--set", "dev", "--chunk-size", invalid, "--max-budget-usd", "1"],
        "invalid_chunk_size",
      );
      expectArgsError(
        ["--set", "dev", "--top-k", invalid, "--max-budget-usd", "1"],
        "invalid_top_k",
      );
    }

    expectArgsError(
      ["--set", "dev", "--chunk-size", "0", "--max-budget-usd", "1"],
      "invalid_chunk_size",
    );
    expectArgsError(["--set", "dev", "--max-budget-usd", "1"], "invalid_chunk_size", {
      ...DEFAULTS,
      chunkSize: 0,
    });
    expectArgsError(["--set", "dev", "--max-budget-usd", "1"], "invalid_top_k", {
      ...DEFAULTS,
      topK: 1.5,
    });
    expectArgsError(["--set", "dev", "--max-budget-usd", "1"], "invalid_model", {
      ...DEFAULTS,
      model: "openrouter/auto",
    });
  });

  it("rejects invalid budgets including zero, signs, exponents, spaces and over-precision", () => {
    const invalidValues = [
      "0",
      "0.0",
      "0.000000000",
      "-0.1",
      "-1",
      "+1",
      "1e-6",
      "1E2",
      "0.1234567890",
      "1.",
      ".5",
      " 1",
      "1 ",
      "\t1",
      "1\n",
      "1,5",
      "NaN",
      "Infinity",
      "abc",
      "",
    ];

    for (const invalid of invalidValues) {
      expectArgsError(["--set", "dev", "--max-budget-usd", invalid], "invalid_max_budget_usd");
    }
  });

  it("never echoes raw values or flags in errors", () => {
    const sentinel = ["SENTINEL", "ARG", "VALUE", "5d1f"].join("_");
    const cases: readonly (readonly [readonly string[], RealArgsErrorCode])[] = [
      [["--set", sentinel, "--max-budget-usd", "1"], "invalid_set"],
      [[`--${sentinel}`, "--set", "dev", "--max-budget-usd", "1"], "unknown_flag"],
      [["--set", "dev", "--chunk-size", sentinel, "--max-budget-usd", "1"], "invalid_chunk_size"],
      [["--set", "dev", "--top-k", sentinel, "--max-budget-usd", "1"], "invalid_top_k"],
      [
        ["--set", "dev", "--model", `provider/${sentinel}@bad`, "--max-budget-usd", "1"],
        "invalid_model",
      ],
      [["--set", "dev", "--max-budget-usd", `-${sentinel}`], "invalid_max_budget_usd"],
      [["--set", "dev", "--max-budget-usd", "1", sentinel], "unexpected_positional"],
    ];

    for (const [argv, code] of cases) {
      const error = expectArgsError(argv, code);
      const text = `${error.message}\n${error.stack ?? ""}\n${JSON.stringify(error)}`;
      expect(text).not.toContain(sentinel);
      expect(text).not.toContain("SENTINEL");
    }
  });
});

describe("parsePreflightArgs", () => {
  it("parses the preflight-only skip-local-model flag alongside the strict real args", () => {
    const withoutSkip = parsePreflightArgs(["--set", "dev", "--max-budget-usd", "1.00"], DEFAULTS);
    expect(withoutSkip).toEqual({
      set: "dev",
      holdoutPath: undefined,
      chunkSize: 300,
      topK: 3,
      model: "test/default-model:free",
      maxBudgetUsd: "1.000000000",
      skipLocalModel: false,
    });

    const withSkipPositions = [
      ["--skip-local-model", "--set", "dev", "--max-budget-usd", "1.00"],
      ["--set", "dev", "--skip-local-model", "--max-budget-usd", "1.00"],
      ["--set", "dev", "--max-budget-usd", "1.00", "--skip-local-model"],
    ];
    for (const argv of withSkipPositions) {
      const parsed = parsePreflightArgs(argv, DEFAULTS);
      expect(parsed.skipLocalModel).toBe(true);
      expect(parsed.set).toBe("dev");
      expect(parsed.maxBudgetUsd).toBe("1.000000000");
    }
    expectArgsError(
      ["--skip-local-model", "--set", "dev", "--max-budget-usd", "1.00"],
      "unknown_flag",
    );
  });

  it("rejects duplicate, unknown, valueless and positional skip-local-model forms", () => {
    const expectPreflightError = (argv: readonly string[], code: RealArgsErrorCode): void => {
      try {
        parsePreflightArgs(argv, DEFAULTS);
      } catch (error) {
        expect(error).toBeInstanceOf(RealArgsError);
        if (error instanceof RealArgsError) {
          expect(error.code).toBe(code);
          return;
        }
      }
      throw new Error("Expected preflight args parsing to fail");
    };

    expectPreflightError(
      ["--set", "dev", "--max-budget-usd", "1", "--skip-local-model", "--skip-local-model"],
      "duplicate_flag",
    );
    expectPreflightError(
      ["--set", "dev", "--max-budget-usd", "1", "--skip-local-model=true"],
      "unknown_flag",
    );
    expectPreflightError(
      ["--skip-local-model", "true", "--set", "dev", "--max-budget-usd", "1"],
      "unexpected_positional",
    );
    expectPreflightError(["--skip-local-model", "--max-budget-usd", "1"], "missing_required_flag");
    expectPreflightError(
      ["--set", "holdout", "--skip-local-model", "--max-budget-usd", "1"],
      "holdout_required",
    );

    const valuePositionCases = [
      ["--set", "--skip-local-model", "dev", "--max-budget-usd", "1"],
      ["--model", "--skip-local-model", "test/model", "--set", "dev", "--max-budget-usd", "1"],
      ["--set", "holdout", "--holdout", "--skip-local-model", "--max-budget-usd", "1"],
      ["--set", "dev", "--chunk-size", "--skip-local-model", "--max-budget-usd", "1"],
      ["--set", "dev", "--top-k", "--skip-local-model", "--max-budget-usd", "1"],
      ["--set", "dev", "--max-budget-usd", "--skip-local-model"],
    ];
    for (const argv of valuePositionCases) {
      expectPreflightError(argv, "missing_flag_value");
    }
  });
});

describe("deriveChunkOverlap", () => {
  it("derives 15 percent rounded down at calibration boundaries and is always below chunk size", () => {
    expect(deriveChunkOverlap(300)).toBe(45);
    expect(deriveChunkOverlap(500)).toBe(75);
    expect(deriveChunkOverlap(800)).toBe(120);

    for (const chunkSize of [1, 2, 3, 4, 5, 6, 7, 10, 20, 99, 100, 101, 300, 500, 800, 1000]) {
      const overlap = deriveChunkOverlap(chunkSize);
      expect(overlap).toBe(Math.floor((chunkSize * 15) / 100));
      expect(overlap).toBeGreaterThanOrEqual(0);
      expect(overlap).toBeLessThan(chunkSize);
    }
  });
});
