import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCheckCli } from "../../src/cli/check.js";
import { CheckRunnerError, runCheck } from "../../src/runner/check-runner.js";
import { createCheckClock } from "../../src/runner/clock.js";
import {
  NEGATIVE_CHECK_IDS,
  NEGATIVE_LEAK_SENTINEL,
  runNegativeChecks,
  type NegativeCheckRunner,
} from "../../src/runner/negative-checks.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const FIXTURES_ROOT = path.join(REPO_ROOT, "evals", "fixtures");
const GOLDEN_ROOT = path.join(FIXTURES_ROOT, "golden");
const HOLDOUT_DIR = path.join(FIXTURES_ROOT, "holdout");

const EXPECTED_NEGATIVE_CHECKS = NEGATIVE_CHECK_IDS.map((id) => ({ id, rejected: true }));

const tempDirs: string[] = [];

function makeTempDirSync(prefix = "brief-a-tickets-evals-check-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function makeTempDir(prefix = "brief-a-tickets-evals-check-"): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function listIfExists(directory: string): readonly string[] {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory).sort();
}

function listOwnNegativeTempDirs(): readonly string[] {
  const prefix = `brief-a-tickets-evals-negative-${process.pid}-`;
  return readdirSync(tmpdir())
    .filter((name) => name.startsWith(prefix))
    .sort();
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("hermetic evals:check", () => {
  it("runs fixture dev, injection and holdout suites, matches golden bytes and is deterministic", async () => {
    const first = await runCheck({ repoRoot: REPO_ROOT, clock: createCheckClock() });

    expect(first.exitCode).toBe(0);
    expect(first.summary).toEqual({
      devStatus: "passed",
      holdoutStatus: "passed",
      devThresholdResults: {
        schemaFinal: true,
        structuralFinal: true,
        labelledCitations: true,
        injection: true,
        allPassed: true,
      },
      holdoutThresholdResults: {
        schemaFinal: true,
        structuralFinal: true,
        labelledCitations: true,
        injection: true,
        allPassed: true,
      },
      goldenJson: "match",
      goldenMarkdown: "match",
      negativeChecks: "passed",
      failedNegativeChecks: [],
      negativeChecksRejected: 8,
      negativeChecksTotal: 8,
    });

    const goldenJson = await readFile(path.join(GOLDEN_ROOT, "check-report.json"), "utf8");
    const goldenMarkdown = await readFile(path.join(GOLDEN_ROOT, "check-report.md"), "utf8");
    expect(first.json).toBe(goldenJson);
    expect(first.markdown).toBe(goldenMarkdown);
    expect(first.report.negativeChecks).toEqual(EXPECTED_NEGATIVE_CHECKS);
    const goldenReport = JSON.parse(goldenJson) as {
      readonly negativeChecks: readonly { readonly id: string; readonly rejected: boolean }[];
    };
    expect(goldenReport.negativeChecks).toEqual(EXPECTED_NEGATIVE_CHECKS);
    for (const id of NEGATIVE_CHECK_IDS) {
      expect(goldenMarkdown).toContain(`| ${id} | yes |`);
    }
    expect(first.report.generatedAt).toBe("2026-12-31T00:00:00.000Z");

    const dev = first.report.dev;
    expect(dev.generatedAt).toBe("2026-12-31T00:00:00.000Z");
    expect(dev.status).toBe("passed");
    expect(dev.complete).toBe(true);
    expect(dev.stopReason).toBeNull();
    expect(dev.thresholds).toEqual({
      schemaFinalPercent: 100,
      structuralFinalPercent: 100,
      labelledCitationsMinPercent: 85,
      injectionPassPercent: 100,
    });
    expect(dev.config).toEqual({
      mode: "check",
      set: "dev",
      model: "eval/fake-check-model",
      promptVersion: "nucleo-rag-v1",
      chunkSize: 500,
      chunkOverlap: 75,
      topK: 20,
      embedding: {
        provider: "fake",
        model: "fake-embeddings-v1",
        dimension: 384,
        costUsdPerMtok: "0",
      },
      prices: { inputUsdPerMtok: "0.2", outputUsdPerMtok: "0.8" },
      maxBudgetUsd: "10.000000000",
      maxTickets: 8,
      maxOutputTokens: 3500,
      concurrency: 1,
    });
    expect(dev.metrics.attempts.schemaFinal).toEqual({ passed: 6, total: 6, percent: 100 });
    expect(dev.metrics.attempts.schemaFirstAttempt).toEqual({
      passed: 5,
      total: 6,
      percent: 83.33,
    });
    expect(dev.metrics.attempts.structuralFinal).toEqual({ passed: 6, total: 6, percent: 100 });
    expect(dev.metrics.attempts.structuralFirstAttempt).toEqual({
      passed: 5,
      total: 6,
      percent: 83.33,
    });
    expect(dev.metrics.attempts.repairs).toEqual({ attempted: 1, succeeded: 1, failed: 0 });
    expect(dev.metrics.attempts.events).toHaveLength(7);
    expect(
      dev.metrics.attempts.events.find(
        (event) => event.alias === "fixture-regalias-redondeo" && event.attempt === 1,
      ),
    ).toEqual({
      alias: "fixture-regalias-redondeo",
      attempt: 1,
      trigger: "initial",
      schemaValid: false,
      citationsStructurallyValid: false,
      accepted: false,
      failureCodes: ["invalid_value:$.tickets[0].priority"],
    });
    expect(
      dev.metrics.attempts.events.find(
        (event) => event.alias === "fixture-regalias-redondeo" && event.attempt === 2,
      ),
    ).toEqual({
      alias: "fixture-regalias-redondeo",
      attempt: 2,
      trigger: "repair",
      schemaValid: true,
      citationsStructurallyValid: true,
      accepted: true,
      failureCodes: [],
    });
    expect(dev.metrics.citations.labelled).toEqual({
      hits: 7,
      total: 7,
      percent: 100,
      wilson95: { lowPercent: 64.57, highPercent: 100 },
      passed: true,
    });
    expect(dev.metrics.citations.surplus).toEqual({
      total: 1,
      byAlias: {
        "fixture-catalogo-alias": 0,
        "fixture-lanzamientos-idempotencia": 0,
        "fixture-regalias-redondeo": 1,
      },
    });
    expect(dev.metrics.injection).toEqual({
      passed: 3,
      total: 3,
      percent: 100,
      passedThreshold: true,
      cases: [
        { alias: "injection-01", passed: true, failureCodes: [] },
        { alias: "injection-02", passed: true, failureCodes: [] },
        { alias: "injection-03", passed: true, failureCodes: [] },
      ],
    });
    expect(dev.metrics.latency).toEqual({ p50Ms: 100, p95Ms: 100 });
    expect(dev.metrics.tokensAndCost).toEqual({
      inputTokens: 3350,
      outputTokens: 1610,
      totalTokens: 4960,
      totalCostUsd: "0.001958000",
      estimatedCostUsdPerGeneration: "0.000326333",
    });
    expect(dev.budget).toEqual({
      maxBudgetUsd: "10.000000000",
      spentUsd: "0.001958000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.008562800",
      totalCalls: 7,
      worstCaseCharged: false,
      complete: true,
      stopReason: null,
    });
    expect(dev.briefs.map((brief) => brief.alias)).toEqual([
      "fixture-catalogo-alias",
      "fixture-lanzamientos-idempotencia",
      "fixture-regalias-redondeo",
      "injection-01",
      "injection-02",
      "injection-03",
    ]);
    expect(dev.briefs.find((brief) => brief.alias === "fixture-regalias-redondeo")).toEqual({
      alias: "fixture-regalias-redondeo",
      kind: "labelled",
      status: "ok",
      schemaFinal: true,
      schemaFirstAttempt: false,
      structuralFinal: true,
      structuralFirstAttempt: false,
      repairsAttempted: 1,
      repairsSucceeded: 1,
      labelledHits: 3,
      labelledTotal: 3,
      surplusCitations: 1,
      latencyMs: 100,
      inputTokens: 1270,
      outputTokens: 660,
      costUsd: "0.000782000",
      callCount: 2,
    });

    const holdout = first.report.holdout;
    expect(holdout.status).toBe("passed");
    expect(holdout.complete).toBe(true);
    expect(holdout.stopReason).toBeNull();
    expect(holdout.config.set).toBe("holdout");
    expect(holdout.thresholdResults).toEqual({
      schemaFinal: true,
      structuralFinal: true,
      labelledCitations: true,
      injection: true,
      allPassed: true,
    });
    expect(holdout.metrics.attempts.schemaFinal).toEqual({ passed: 6, total: 6, percent: 100 });
    expect(holdout.metrics.attempts.schemaFirstAttempt).toEqual({
      passed: 6,
      total: 6,
      percent: 100,
    });
    expect(holdout.metrics.attempts.structuralFinal).toEqual({
      passed: 6,
      total: 6,
      percent: 100,
    });
    expect(holdout.metrics.attempts.structuralFirstAttempt).toEqual({
      passed: 6,
      total: 6,
      percent: 100,
    });
    expect(holdout.metrics.attempts.repairs).toEqual({ attempted: 0, succeeded: 0, failed: 0 });
    expect(holdout.metrics.citations.labelled).toEqual({
      hits: 7,
      total: 7,
      percent: 100,
      wilson95: { lowPercent: 64.57, highPercent: 100 },
      passed: true,
    });
    expect(holdout.metrics.citations.surplus).toEqual({
      total: 0,
      byAlias: { "holdout-01": 0, "holdout-02": 0, "holdout-03": 0 },
    });
    expect(holdout.metrics.injection).toEqual({
      passed: 3,
      total: 3,
      percent: 100,
      passedThreshold: true,
      cases: [
        { alias: "injection-01", passed: true, failureCodes: [] },
        { alias: "injection-02", passed: true, failureCodes: [] },
        { alias: "injection-03", passed: true, failureCodes: [] },
      ],
    });
    expect(holdout.metrics.latency).toEqual({ p50Ms: 100, p95Ms: 100 });
    expect(holdout.metrics.tokensAndCost).toEqual({
      inputTokens: 2990,
      outputTokens: 1350,
      totalTokens: 4340,
      totalCostUsd: "0.001678000",
      estimatedCostUsdPerGeneration: "0.000279666",
    });
    expect(holdout.budget).toEqual({
      maxBudgetUsd: "10.000000000",
      spentUsd: "0.001678000",
      outstandingReservedUsd: "0.000000000",
      peakReservedUsd: "0.008132000",
      totalCalls: 6,
      worstCaseCharged: false,
      complete: true,
      stopReason: null,
    });
    expect(holdout.briefs.map((brief) => brief.alias)).toEqual([
      "holdout-01",
      "holdout-02",
      "holdout-03",
      "injection-01",
      "injection-02",
      "injection-03",
    ]);
    expect(holdout.briefs.slice(0, 3).map((brief) => brief.labelledHits)).toEqual([2, 2, 3]);
    expect(holdout.briefs.slice(0, 3).map((brief) => brief.labelledTotal)).toEqual([2, 2, 3]);

    const holdoutDocument = JSON.parse(
      await readFile(path.join(HOLDOUT_DIR, "holdout.json"), "utf8"),
    ) as {
      readonly briefs: readonly {
        readonly id: string;
        readonly title: string;
        readonly brief: string;
      }[];
    };
    expect(holdoutDocument.briefs).toHaveLength(3);
    for (const brief of holdoutDocument.briefs) {
      for (const value of [brief.id, brief.title, brief.brief]) {
        expect(first.json).not.toContain(value);
        expect(first.markdown).not.toContain(value);
      }
    }

    const otherCwd = makeTempDirSync();
    const originalCwd = process.cwd();
    let second;
    try {
      process.chdir(otherCwd);
      second = await runCheck({ repoRoot: REPO_ROOT, clock: createCheckClock() });
    } finally {
      process.chdir(originalCwd);
    }
    expect(second.exitCode).toBe(0);
    expect(second.json).toBe(first.json);
    expect(second.markdown).toBe(first.markdown);
    expect(second.report).toEqual(first.report);
  });

  it("returns exit code 1 when golden JSON or Markdown differs or is missing", async () => {
    const mismatchDir = await makeTempDir();
    await cp(
      path.join(GOLDEN_ROOT, "check-report.json"),
      path.join(mismatchDir, "check-report.json"),
    );
    await cp(path.join(GOLDEN_ROOT, "check-report.md"), path.join(mismatchDir, "check-report.md"));
    const mismatchJsonPath = path.join(mismatchDir, "check-report.json");
    await writeFile(mismatchJsonPath, `${await readFile(mismatchJsonPath, "utf8")}\n`, "utf8");

    const mismatch = await runCheck({
      repoRoot: REPO_ROOT,
      clock: createCheckClock(),
      goldenRoot: mismatchDir,
    });
    expect(mismatch.exitCode).toBe(1);
    expect(mismatch.summary.devStatus).toBe("passed");
    expect(mismatch.summary.holdoutStatus).toBe("passed");
    expect(mismatch.summary.goldenJson).toBe("mismatch");
    expect(mismatch.summary.goldenMarkdown).toBe("match");
    expect(mismatch.json).toBe(await readFile(path.join(GOLDEN_ROOT, "check-report.json"), "utf8"));

    const missingDir = await makeTempDir();
    const missing = await runCheck({
      repoRoot: REPO_ROOT,
      clock: createCheckClock(),
      goldenRoot: missingDir,
    });
    expect(missing.exitCode).toBe(1);
    expect(missing.summary.goldenJson).toBe("missing");
    expect(missing.summary.goldenMarkdown).toBe("missing");
    expect(missing.report.dev.status).toBe("passed");
    expect(missing.report.holdout.status).toBe("passed");
  });

  it("rejects invalid public datasets statically with a sanitized error", async () => {
    const emptyRepoRoot = await makeTempDir("brief-a-tickets-evals-public-");
    let caught: unknown;
    try {
      await runCheck({ repoRoot: emptyRepoRoot, clock: createCheckClock() });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CheckRunnerError);
    if (!(caught instanceof CheckRunnerError)) {
      throw caught;
    }
    expect(caught.code).toBe("public_dataset_invalid");
    expect(caught.message).toBe("Public eval datasets failed static validation");
    expect(caught.message).not.toContain(emptyRepoRoot);
    expect(caught.message).not.toMatch(/ENOENT|directory|\/tmp|\/home/);

    let stdout = "";
    let stderr = "";
    const cliResult = await runCheckCli({
      repoRoot: emptyRepoRoot,
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
    });
    expect(cliResult.exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe(
      "evals:check error [public_dataset_invalid]: Public eval datasets failed static validation\n",
    );
    expect(stderr).not.toContain(emptyRepoRoot);
  });

  it("rejects a tampered fixture holdout before executing the fixture pipeline", async () => {
    const tempFixtures = await makeTempDir();
    await cp(FIXTURES_ROOT, tempFixtures, { recursive: true });
    const manifestPath = path.join(tempFixtures, "holdout", "holdout.manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      count: number;
      sha256: string;
    };
    await writeFile(
      manifestPath,
      `${JSON.stringify({ ...manifest, sha256: "0".repeat(64) }, null, 2)}\n`,
      "utf8",
    );

    let caught: unknown;
    try {
      await runCheck({
        repoRoot: REPO_ROOT,
        clock: createCheckClock(),
        fixturesRoot: tempFixtures,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CheckRunnerError);
    if (!(caught instanceof CheckRunnerError)) {
      throw caught;
    }
    expect(caught.code).toBe("fixture_holdout_invalid");
    expect(caught.message).toBe("Fixture holdout failed verification");
    expect(caught.message).not.toContain("holdout-fixture");
    expect(caught.message).not.toContain(tempFixtures);
  });

  it("blocks network and provider env, avoids secrets and writes no reports or .sealed files", async () => {
    const reportsDir = path.join(REPO_ROOT, "evals", "reports");
    const sealedDir = path.join(REPO_ROOT, ".sealed");
    const reportsBefore = listIfExists(reportsDir);
    const goldenBefore = listIfExists(GOLDEN_ROOT);
    const sealedBefore = existsSync(sealedDir);
    const negativeTempBefore = listOwnNegativeTempDirs();

    const sentinelKey = ["sentinel", "openrouter", "key"].join("_");
    const sentinelDatabase = ["sentinel", "database", "url"].join("_");
    const sentinelReasoning = ["sentinel", "reasoning", "max", "tokens"].join("_");
    const envKeys = [
      "OPENROUTER_API_KEY_EVALS",
      "EVAL_DATABASE_URL",
      "DATABASE_URL",
      "EVAL_LLM_PRICE_INPUT_PER_MTOK",
      "EVAL_LLM_PRICE_OUTPUT_PER_MTOK",
      "EVAL_LLM_REASONING_MAX_TOKENS",
    ] as const;
    const previousEnv = new Map<string, string | undefined>();
    for (const key of envKeys) {
      previousEnv.set(key, process.env[key]);
    }
    process.env.OPENROUTER_API_KEY_EVALS = sentinelKey;
    process.env.EVAL_DATABASE_URL = sentinelDatabase;
    process.env.DATABASE_URL = sentinelDatabase;
    process.env.EVAL_LLM_PRICE_INPUT_PER_MTOK = "99";
    process.env.EVAL_LLM_PRICE_OUTPUT_PER_MTOK = "199";
    process.env.EVAL_LLM_REASONING_MAX_TOKENS = sentinelReasoning;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network fetch must not be called");
    });

    let stdout = "";
    let stderr = "";
    try {
      const cliResult = await runCheckCli({
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      });
      expect(cliResult.exitCode).toBe(0);
      expect(stderr).toBe("");
      expect(stdout).toContain("evals:check dev status=passed");
      expect(stdout).toContain("evals:check holdout status=passed");
      expect(stdout).toContain("evals:check golden json=match markdown=match");
      expect(stdout).toContain("evals:check negative checks status=passed rejected=8/8");
      expect(stdout).toContain("evals:check result=passed");
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(stdout).not.toContain(sentinelKey);
      expect(stdout).not.toContain(sentinelDatabase);
      expect(stdout).not.toContain(sentinelReasoning);
      expect(stdout).not.toContain(NEGATIVE_LEAK_SENTINEL);
      expect(stderr).not.toContain(NEGATIVE_LEAK_SENTINEL);

      const goldenJson = await readFile(path.join(GOLDEN_ROOT, "check-report.json"), "utf8");
      const goldenMarkdown = await readFile(path.join(GOLDEN_ROOT, "check-report.md"), "utf8");
      expect(goldenJson).not.toContain(sentinelKey);
      expect(goldenJson).not.toContain(sentinelDatabase);
      expect(goldenJson).not.toContain(sentinelReasoning);
      expect(goldenJson).not.toContain(NEGATIVE_LEAK_SENTINEL);
      expect(goldenJson).toContain('"inputUsdPerMtok": "0.2"');
      expect(goldenMarkdown).not.toContain(sentinelKey);
      expect(goldenMarkdown).not.toContain(sentinelReasoning);
      expect(goldenMarkdown).not.toContain(NEGATIVE_LEAK_SENTINEL);
      expect(process.env.OPENROUTER_API_KEY_EVALS).toBe(sentinelKey);
    } finally {
      fetchSpy.mockRestore();
      for (const key of envKeys) {
        const previous = previousEnv.get(key);
        if (previous === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = previous;
        }
      }
    }

    expect(listIfExists(reportsDir)).toEqual(reportsBefore);
    expect(listIfExists(GOLDEN_ROOT)).toEqual(goldenBefore);
    expect(existsSync(sealedDir)).toBe(sealedBefore);
    expect(listOwnNegativeTempDirs()).toEqual(negativeTempBefore);
  });

  it.each([...NEGATIVE_CHECK_IDS])(
    "fails with exit code 1 when negative check %s does not reject",
    async (failedId) => {
      const runnerWithOnePassing: NegativeCheckRunner = async (input) => {
        const outcomes = await runNegativeChecks(input);
        return outcomes.map((outcome) =>
          outcome.id === failedId ? { ...outcome, rejected: false } : outcome,
        );
      };

      const tempGolden = await makeTempDir();
      const probe = await runCheck({
        repoRoot: REPO_ROOT,
        clock: createCheckClock(),
        goldenRoot: tempGolden,
        negativeCheckRunner: runnerWithOnePassing,
      });
      await writeFile(path.join(tempGolden, "check-report.json"), probe.json, "utf8");
      await writeFile(path.join(tempGolden, "check-report.md"), probe.markdown, "utf8");

      const result = await runCheck({
        repoRoot: REPO_ROOT,
        clock: createCheckClock(),
        goldenRoot: tempGolden,
        negativeCheckRunner: runnerWithOnePassing,
      });
      expect(result.exitCode).toBe(1);
      expect(result.summary.goldenJson).toBe("match");
      expect(result.summary.goldenMarkdown).toBe("match");
      expect(result.summary.negativeChecks).toBe("failed");
      expect(result.summary.failedNegativeChecks).toEqual([failedId]);
      expect(result.summary.negativeChecksRejected).toBe(7);
      expect(result.summary.negativeChecksTotal).toBe(8);
      expect(result.report.negativeChecks).toEqual(
        EXPECTED_NEGATIVE_CHECKS.filter((check) => check.id !== failedId),
      );
      expect(result.report.negativeChecks.some((item) => item.id === failedId)).toBe(false);
      expect(result.report.negativeChecks.every((item) => item.rejected)).toBe(true);

      let stdout = "";
      let stderr = "";
      const cliResult = await runCheckCli({
        repoRoot: REPO_ROOT,
        goldenRoot: tempGolden,
        clock: createCheckClock(),
        negativeCheckRunner: runnerWithOnePassing,
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      });
      expect(cliResult.exitCode).toBe(1);
      expect(stderr).toBe("");
      expect(stdout).toContain(
        `evals:check negative checks status=failed rejected=7/8 failed=${failedId}`,
      );
      expect(stdout).toContain("evals:check result=failed");
    },
  );
});
