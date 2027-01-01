import { describe, expect, it } from "vitest";
import { createLeakDetector, evaluateMetrics } from "../../src/metrics/index.js";
import {
  buildEvalReport,
  type EvalReport,
  type WrittenReportPaths,
} from "../../src/report/index.js";
import {
  OutputCapture,
  createLeakFailedReport,
  hasReportLeak,
  hasWrittenReportLeak,
  readWrittenReportArtifacts,
  secretValuesFromEnv,
} from "../../src/runner/real-report-safety.js";

const SENTINEL = ["SENTINEL", "OUTPUT", "LEAK", "41c9"].join("_");

function makeCapture() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    writers: {
      stdout: (text: string) => {
        stdout.push(text);
      },
      stderr: (text: string) => {
        stderr.push(text);
      },
    },
  };
}

describe("OutputCapture", () => {
  it("captures clean stdout and stderr and flushes both streams", () => {
    const capture = new OutputCapture();
    const output = makeCapture();
    const detector = createLeakDetector([SENTINEL]);

    capture.writeStdout("summary line\n");
    capture.writeStderr("error line\n");

    expect(capture.scan(detector)).toEqual({
      leaked: false,
      stdoutLeaked: false,
      stderrLeaked: false,
    });
    expect(capture.flush(detector, output.writers)).toEqual({
      leaked: false,
      stdoutLeaked: false,
      stderrLeaked: false,
    });
    expect(output.stdout).toEqual(["summary line\n"]);
    expect(output.stderr).toEqual(["error line\n"]);
  });

  it("scans both streams before flushing and never flushes a leaked stream", () => {
    const capture = new OutputCapture();
    const output = makeCapture();
    const detector = createLeakDetector([SENTINEL]);

    capture.writeStdout("clean summary\n");
    capture.writeStderr(`leak ${SENTINEL}\n`);

    expect(capture.flush(detector, output.writers)).toEqual({
      leaked: true,
      stdoutLeaked: false,
      stderrLeaked: true,
    });
    expect(output.stdout).toEqual(["clean summary\n"]);
    expect(output.stderr).toEqual([]);

    const stdoutLeak = new OutputCapture();
    const stdoutOutput = makeCapture();
    stdoutLeak.writeStdout(`leak ${SENTINEL}\n`);
    stdoutLeak.writeStderr("clean error\n");
    expect(stdoutLeak.flush(detector, stdoutOutput.writers)).toEqual({
      leaked: true,
      stdoutLeaked: true,
      stderrLeaked: false,
    });
    expect(stdoutOutput.stdout).toEqual([]);
    expect(stdoutOutput.stderr).toEqual(["clean error\n"]);
  });
});

describe("report leak scanning helpers", () => {
  const detector = createLeakDetector([SENTINEL]);
  const clean = {
    json: '{"status":"passed"}',
    markdown: "# Eval report\n",
    reportsDirectory: "/tmp/evals/reports",
    summary: "evals:real status=passed",
  };

  it("scans rendered report text, directory path and summary", () => {
    expect(hasReportLeak({ detector, ...clean })).toBe(false);
    expect(hasReportLeak({ detector, ...clean, json: `{"x":"${SENTINEL}"}` })).toBe(true);
    expect(hasReportLeak({ detector, ...clean, markdown: `# ${SENTINEL}` })).toBe(true);
    expect(hasReportLeak({ detector, ...clean, reportsDirectory: `/tmp/${SENTINEL}` })).toBe(true);
    expect(hasReportLeak({ detector, ...clean, summary: `leak ${SENTINEL}` })).toBe(true);
  });

  it("scans rendered strings, paths, summary and re-read disk artifact contents", () => {
    const paths: WrittenReportPaths = {
      json: "/tmp/evals/reports/dev.json",
      markdown: "/tmp/evals/reports/dev.md",
    };
    const input = {
      detector,
      json: clean.json,
      markdown: clean.markdown,
      summary: clean.summary,
      paths,
      artifactJson: clean.json,
      artifactMarkdown: clean.markdown,
    };

    expect(hasWrittenReportLeak(input)).toBe(false);
    expect(hasWrittenReportLeak({ ...input, json: SENTINEL })).toBe(true);
    expect(hasWrittenReportLeak({ ...input, markdown: SENTINEL })).toBe(true);
    expect(hasWrittenReportLeak({ ...input, summary: SENTINEL })).toBe(true);
    expect(hasWrittenReportLeak({ ...input, paths: { ...paths, json: `/tmp/${SENTINEL}` } })).toBe(
      true,
    );
    expect(hasWrittenReportLeak({ ...input, paths: { ...paths, markdown: `/tmp/${SENTINEL}` } })).toBe(
      true,
    );
    expect(hasWrittenReportLeak({ ...input, artifactJson: `disk ${SENTINEL}` })).toBe(true);
    expect(hasWrittenReportLeak({ ...input, artifactMarkdown: `disk ${SENTINEL}` })).toBe(true);
  });

  it("re-reads both written artifact paths through the supplied reader", async () => {
    const paths: WrittenReportPaths = {
      json: "/tmp/evals/reports/dev.json",
      markdown: "/tmp/evals/reports/dev.md",
    };
    const calls: string[] = [];
    const artifacts = await readWrittenReportArtifacts(paths, async (filePath) => {
      calls.push(filePath);
      return filePath.endsWith(".json") ? '{"disk":true}\n' : "# disk\n";
    });

    expect(calls).toEqual([paths.json, paths.markdown]);
    expect(artifacts).toEqual({ json: '{"disk":true}\n', markdown: "# disk\n" });
  });

  it("extracts only string secret values from the eval env", () => {
    const pricing = {
      model: "test/model",
      isFree: true,
      inputUsdPerMtok: "0",
      outputUsdPerMtok: "0",
      inputNanoUsdPerMtok: 0n,
      outputNanoUsdPerMtok: 0n,
    };

    expect(
      secretValuesFromEnv({
        apiKey: "api-key",
        databaseUrl: "postgres://u:p@host/db",
        pricing,
      }),
    ).toEqual(["api-key", "postgres://u:p@host/db"]);
    expect(
      secretValuesFromEnv({
        apiKey: undefined as unknown as string,
        databaseUrl: "postgres://u:p@host/db",
        pricing,
      }),
    ).toEqual(["postgres://u:p@host/db"]);
    expect(secretValuesFromEnv(undefined)).toEqual([]);
  });
});

describe("leak failure report builder", () => {
  it("redacts secrets and fails closed while preserving the report type surface", () => {
    const leakedReport = buildEvalReport({
      config: {
        mode: "real",
        set: "dev",
        model: `test/${SENTINEL}:free`,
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
        prices: { inputUsdPerMtok: "0", outputUsdPerMtok: "0" },
        maxBudgetUsd: "1.000000000",
        maxTickets: 8,
        maxOutputTokens: 3500,
        concurrency: 1,
      },
      generatedAt: "2026-03-04T05:06:07.000Z",
      metrics: evaluateMetrics({ planned: [], runs: [] }),
      budget: {
        maxBudgetUsd: "1.000000000",
        spentUsd: "0.000000000",
        outstandingReservedUsd: "0.000000000",
        peakReservedUsd: "0.000000000",
        totalCalls: 0,
        worstCaseCharged: false,
        complete: true,
        stopReason: null,
      },
      injectionCases: [],
    });
    const detector = createLeakDetector([SENTINEL]);
    let buildCalls = 0;

    const redacted: EvalReport = createLeakFailedReport({
      buildReport: (leakDetected) => {
        buildCalls += 1;
        expect(leakDetected).toBe(true);
        return leakedReport;
      },
      detector,
      secrets: {
        rawLiterals: [SENTINEL],
        credentialLiterals: [],
        literalCredentials: [],
      },
    });

    expect(buildCalls).toBe(1);
    expect(redacted.status).toBe("failed");
    expect(JSON.stringify(redacted)).not.toContain(SENTINEL);
  });
});
