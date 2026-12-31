import path from "node:path";
import { fileURLToPath } from "node:url";
import { repoRootPath } from "@brief-a-tickets/api/eval";
import type { EvalReport } from "../report/index.js";
import { CheckRunnerError, runCheck, type RunCheckResult } from "../runner/check-runner.js";
import { createCheckClock, type Clock } from "../runner/clock.js";

export interface CheckCliOptions {
  readonly repoRoot?: string;
  readonly fixturesRoot?: string;
  readonly goldenRoot?: string;
  readonly clock?: Clock;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

export interface CheckCliResult {
  readonly exitCode: 0 | 1;
}

export async function runCheckCli(options: CheckCliOptions = {}): Promise<CheckCliResult> {
  const writeStdout = options.stdout ?? ((text: string) => process.stdout.write(text));
  const writeStderr = options.stderr ?? ((text: string) => process.stderr.write(text));

  try {
    const result = await runCheck({
      repoRoot: options.repoRoot ?? repoRootPath(),
      clock: options.clock ?? createCheckClock(),
      ...(options.fixturesRoot !== undefined ? { fixturesRoot: options.fixturesRoot } : {}),
      ...(options.goldenRoot !== undefined ? { goldenRoot: options.goldenRoot } : {}),
    });
    writeStdout(formatSummary(result));
    return { exitCode: result.exitCode };
  } catch (error) {
    if (error instanceof CheckRunnerError) {
      writeStderr(`evals:check error [${error.code}]: ${error.message}\n`);
    } else {
      writeStderr("evals:check error [unexpected_failure]: Eval check failed\n");
    }
    return { exitCode: 1 };
  }
}

function formatSummary(result: RunCheckResult): string {
  const summary = result.summary;
  const lines = [
    `evals:check dev status=${summary.devStatus} ${formatThresholds(summary.devThresholdResults)}`,
    `evals:check holdout status=${summary.holdoutStatus} ${formatThresholds(summary.holdoutThresholdResults)}`,
    `evals:check golden json=${summary.goldenJson} markdown=${summary.goldenMarkdown}`,
    `evals:check result=${result.exitCode === 0 ? "passed" : "failed"}`,
  ];
  return `${lines.join("\n")}\n`;
}

function formatThresholds(results: EvalReport["thresholdResults"]): string {
  const flag = (value: boolean): string => (value ? "pass" : "fail");
  return [
    `schemaFinal=${flag(results.schemaFinal)}`,
    `structuralFinal=${flag(results.structuralFinal)}`,
    `labelledCitations=${flag(results.labelledCitations)}`,
    `injection=${flag(results.injection)}`,
    `all=${flag(results.allPassed)}`,
  ].join(" ");
}

async function main(): Promise<void> {
  const result = await runCheckCli();
  process.exitCode = result.exitCode;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  void main().catch(() => {
    process.stderr.write("evals:check error [unexpected_failure]: Eval check failed\n");
    process.exitCode = 1;
  });
}
