import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BudgetSnapshot } from "../../src/budget/index.js";
import { evaluateMetrics } from "../../src/metrics/index.js";
import {
  buildEvalReport,
  renderMarkdown,
  renderReportJson,
  ReportWriteError,
  writeReport,
  type EvalRunConfig,
  type EvalSet,
} from "../../src/report/index.js";
import type { Clock } from "../../src/runner/clock.js";

const FIXED_AT = "2026-03-04T05:06:07.999Z";
const STAMP = "20260304T050607Z";
const DB_PASSWORD = ["s3cret", "Pass", "9876"].join("");
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-evals-write-report-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function fixedClock(input: Date | string = FIXED_AT): Clock {
  const date = typeof input === "string" ? new Date(input) : input;
  return {
    now: () => new Date(date.getTime()),
    monotonicMs: () => 42,
  };
}

function invalidClock(): Clock {
  return {
    now: () => new Date(Number.NaN),
    monotonicMs: () => 0,
  };
}

function makeConfigWithExtras(): EvalRunConfig {
  return {
    mode: "real",
    set: "dev",
    model: "test/model-v1",
    promptVersion: "prompt-v1",
    chunkSize: 500,
    chunkOverlap: 75,
    topK: 5,
    embedding: {
      provider: "local",
      model: "local-embed",
      dimension: 384,
      costUsdPerMtok: "0",
    },
    prices: {
      inputUsdPerMtok: "0",
      outputUsdPerMtok: "0",
    },
    maxBudgetUsd: "1.000000000",
    maxTickets: 8,
    maxOutputTokens: 3500,
    concurrency: 1,
    brief: ["SENTINEL", "BRIEF", "WRITE"].join("_"),
    apiKey: ["SENTINEL", "KEY", "WRITE"].join("_"),
  } as unknown as EvalRunConfig;
}

function makeBudgetWithExtras(): BudgetSnapshot {
  return {
    maxBudgetUsd: "1.000000000",
    spentUsd: "0.000000000",
    outstandingReservedUsd: "0.000000000",
    peakReservedUsd: "0.000000000",
    totalCalls: 0,
    worstCaseCharged: false,
    complete: true,
    stopReason: null,
    databaseUrl: ["postgres", "://", "eval_user", ":", DB_PASSWORD, "@", "host", "/db"].join(""),
  } as unknown as BudgetSnapshot;
}

describe("atomic report writing", () => {
  it("writes a unique JSON and Markdown pair under set and compact UTC timestamp", async () => {
    const root = makeTempDir();
    const reportsDir = path.join(root, "nested", "reports");
    const json = '{"ok":true}\n';
    const markdown = "# Eval report\n";
    const result = await writeReport({
      set: "dev",
      clock: fixedClock(),
      json,
      markdown,
      reportsDir,
    });

    expect(result).toEqual({
      json: path.join(reportsDir, `dev-${STAMP}.json`),
      markdown: path.join(reportsDir, `dev-${STAMP}.md`),
    });
    expect(await readFile(result.json, "utf8")).toBe(json);
    expect(await readFile(result.markdown, "utf8")).toBe(markdown);
    expect((await readdir(reportsDir)).sort()).toEqual(
      [`dev-${STAMP}.json`, `dev-${STAMP}.md`].sort(),
    );
  });

  it("derives the filename timestamp from the injected clock in UTC", async () => {
    const reportsDir = makeTempDir();
    const result = await writeReport({
      set: "holdout",
      clock: fixedClock("2026-03-04T05:06:07.999+02:00"),
      json: "{}\n",
      markdown: "# md\n",
      reportsDir,
    });

    expect(path.basename(result.json)).toBe("holdout-20260304T030607Z.json");
    expect(path.basename(result.markdown)).toBe("holdout-20260304T030607Z.md");
  });

  it("adds collision suffixes and never overwrites existing reports", async () => {
    const reportsDir = makeTempDir();
    const baseJson = path.join(reportsDir, `dev-${STAMP}.json`);
    const baseMarkdown = path.join(reportsDir, `dev-${STAMP}.md`);
    await writeFile(baseJson, "existing json");
    await writeFile(baseMarkdown, "existing markdown");

    const second = await writeReport({
      set: "dev",
      clock: fixedClock(),
      json: "second json\n",
      markdown: "second markdown\n",
      reportsDir,
    });
    expect(second).toEqual({
      json: path.join(reportsDir, `dev-${STAMP}-2.json`),
      markdown: path.join(reportsDir, `dev-${STAMP}-2.md`),
    });
    expect(await readFile(baseJson, "utf8")).toBe("existing json");
    expect(await readFile(baseMarkdown, "utf8")).toBe("existing markdown");
    expect(await readFile(second.json, "utf8")).toBe("second json\n");
    expect(await readFile(second.markdown, "utf8")).toBe("second markdown\n");

    const third = await writeReport({
      set: "dev",
      clock: fixedClock(),
      json: "third json\n",
      markdown: "third markdown\n",
      reportsDir,
    });
    expect(third).toEqual({
      json: path.join(reportsDir, `dev-${STAMP}-3.json`),
      markdown: path.join(reportsDir, `dev-${STAMP}-3.md`),
    });
    expect(await readFile(second.json, "utf8")).toBe("second json\n");
    expect((await readdir(reportsDir)).some((name) => name.endsWith(".tmp"))).toBe(false);
  });

  it("skips a suffix when either half of the pair already exists", async () => {
    const reportsDir = makeTempDir();
    const existingMarkdown = path.join(reportsDir, `dev-${STAMP}.md`);
    await writeFile(existingMarkdown, "existing markdown");

    const result = await writeReport({
      set: "dev",
      clock: fixedClock(),
      json: "new json\n",
      markdown: "new markdown\n",
      reportsDir,
    });

    expect(result).toEqual({
      json: path.join(reportsDir, `dev-${STAMP}-2.json`),
      markdown: path.join(reportsDir, `dev-${STAMP}-2.md`),
    });
    expect(readdirSync(reportsDir).includes(`dev-${STAMP}.json`)).toBe(false);
    expect(await readFile(existingMarkdown, "utf8")).toBe("existing markdown");
  });

  it("resolves concurrent writes to distinct non-overlapping pairs", async () => {
    const reportsDir = makeTempDir();
    const [first, second] = await Promise.all([
      writeReport({
        set: "holdout",
        clock: fixedClock(),
        json: "first json\n",
        markdown: "first markdown\n",
        reportsDir,
      }),
      writeReport({
        set: "holdout",
        clock: fixedClock(),
        json: "second json\n",
        markdown: "second markdown\n",
        reportsDir,
      }),
    ]);

    expect(first.json).not.toBe(second.json);
    expect(first.markdown).not.toBe(second.markdown);
    for (const result of [first, second]) {
      const jsonContent = await readFile(result.json, "utf8");
      const markdownContent = await readFile(result.markdown, "utf8");
      if (jsonContent === "first json\n") {
        expect(markdownContent).toBe("first markdown\n");
      } else {
        expect(jsonContent).toBe("second json\n");
        expect(markdownContent).toBe("second markdown\n");
      }
    }
    const names = (await readdir(reportsDir)).sort();
    expect(names).toEqual(
      [
        `holdout-${STAMP}.json`,
        `holdout-${STAMP}.md`,
        `holdout-${STAMP}-2.json`,
        `holdout-${STAMP}-2.md`,
      ].sort(),
    );
    expect(names.some((name) => name.endsWith(".tmp"))).toBe(false);
  });

  it("rejects invalid sets and timestamps before creating files", async () => {
    const root = makeTempDir();
    const reportsDir = path.join(root, "missing-reports");

    await expect(
      writeReport({
        set: "production" as EvalSet,
        clock: fixedClock(),
        json: "{}\n",
        markdown: "# md\n",
        reportsDir,
      }),
    ).rejects.toMatchObject({ code: "invalid_set" });

    await expect(
      writeReport({
        set: "dev",
        clock: invalidClock(),
        json: "{}\n",
        markdown: "# md\n",
        reportsDir,
      }),
    ).rejects.toBeInstanceOf(ReportWriteError);
    await expect(
      writeReport({
        set: "dev",
        clock: invalidClock(),
        json: "{}\n",
        markdown: "# md\n",
        reportsDir,
      }),
    ).rejects.toMatchObject({ code: "invalid_timestamp" });
    expect(readdirSync(root)).toEqual([]);
  });

  it("cleans up and reports a sanitized failure when the target directory is unwritable", async () => {
    const reportsDir = makeTempDir();
    chmodSync(reportsDir, 0o500);
    try {
      await expect(
        writeReport({
          set: "dev",
          clock: fixedClock(),
          json: "{}\n",
          markdown: "# md\n",
          reportsDir,
        }),
      ).rejects.toMatchObject({ code: "report_write_failed" });
      expect(readdirSync(reportsDir)).toEqual([]);
    } finally {
      chmodSync(reportsDir, 0o700);
    }
  });

  it("writes sanitized report artifacts without sentinel briefs, keys or credential URLs", async () => {
    const reportsDir = makeTempDir();
    const report = buildEvalReport({
      config: makeConfigWithExtras(),
      generatedAt: FIXED_AT,
      metrics: evaluateMetrics({ planned: [], runs: [] }),
      budget: makeBudgetWithExtras(),
      injectionCases: [],
      failureReasons: [],
    });
    const json = renderReportJson(report);
    const markdown = renderMarkdown(report);
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    let result: Awaited<ReturnType<typeof writeReport>> | undefined;
    let stdoutCalls = 0;
    let stderrCalls = 0;
    try {
      result = await writeReport({
        set: "dev",
        clock: fixedClock(),
        json,
        markdown,
        reportsDir,
      });
      stdoutCalls = stdoutSpy.mock.calls.length;
      stderrCalls = stderrSpy.mock.calls.length;
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
    expect(stdoutCalls).toBe(0);
    expect(stderrCalls).toBe(0);
    if (result === undefined) {
      throw new Error("writeReport did not return paths");
    }
    const written = `${readFileSync(result.json, "utf8")}${readFileSync(result.markdown, "utf8")}`;

    for (const sentinel of [
      "SENTINEL_BRIEF_WRITE",
      "SENTINEL_KEY_WRITE",
      DB_PASSWORD,
      "postgres://",
    ]) {
      expect(written).not.toContain(sentinel);
    }
    expect(readFileSync(result.json, "utf8")).toBe(json);
    expect(readFileSync(result.markdown, "utf8")).toBe(markdown);
  });
});
