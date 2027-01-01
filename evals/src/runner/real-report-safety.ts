import { readFile, unlink } from "node:fs/promises";
import type { RealEvalEnv } from "../config/real-env.js";
import { extractSecrets, redactSecrets, type LeakDetector } from "../metrics/index.js";
import type { ExtractedSecrets } from "../metrics/secrets.js";
import {
  renderMarkdown,
  renderReportJson,
  type EvalReport,
  type WrittenReportPaths,
} from "../report/index.js";
import { formatErrorLine, RealRuntimeError } from "./real-errors.js";

export type ReportArtifactReader = (filePath: string) => Promise<string>;

export interface OutputStreamWriters {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

export interface OutputLeakScan {
  readonly leaked: boolean;
  readonly stdoutLeaked: boolean;
  readonly stderrLeaked: boolean;
}

export class OutputCapture {
  private readonly entries: { readonly stream: "stdout" | "stderr"; readonly text: string }[] = [];

  writeStdout(text: string): void {
    this.entries.push({ stream: "stdout", text });
  }

  writeStderr(text: string): void {
    this.entries.push({ stream: "stderr", text });
  }

  scan(detector: LeakDetector): OutputLeakScan {
    const stdoutLeaked = this.entries.some(
      (entry) => entry.stream === "stdout" && detector.scan(entry.text).leaked,
    );
    const stderrLeaked = this.entries.some(
      (entry) => entry.stream === "stderr" && detector.scan(entry.text).leaked,
    );
    return { leaked: stdoutLeaked || stderrLeaked, stdoutLeaked, stderrLeaked };
  }

  flush(detector: LeakDetector, writers: OutputStreamWriters): OutputLeakScan {
    const scan = this.scan(detector);
    for (const entry of this.entries) {
      if (entry.stream === "stdout" && !scan.stdoutLeaked) {
        writers.stdout(entry.text);
      } else if (entry.stream === "stderr" && !scan.stderrLeaked) {
        writers.stderr(entry.text);
      }
    }
    return scan;
  }
}

export function secretValuesFromEnv(env: RealEvalEnv | undefined): readonly string[] {
  const values: string[] = [];
  if (typeof env?.apiKey === "string") {
    values.push(env.apiKey);
  }
  if (typeof env?.databaseUrl === "string") {
    values.push(env.databaseUrl);
  }
  return values;
}

export interface ReportLeakScanInput {
  readonly detector: LeakDetector;
  readonly json: string;
  readonly markdown: string;
  readonly reportsDirectory: string;
  readonly summary: string;
}

export function hasReportLeak(input: ReportLeakScanInput): boolean {
  const { detector } = input;
  return (
    detector.scan(input.json).leaked ||
    detector.scan(input.markdown).leaked ||
    detector.scan(input.reportsDirectory).leaked ||
    detector.scan(input.summary).leaked
  );
}

export interface WrittenReportLeakScanInput {
  readonly detector: LeakDetector;
  readonly json: string;
  readonly markdown: string;
  readonly summary: string;
  readonly paths: WrittenReportPaths;
  readonly artifactJson: string;
  readonly artifactMarkdown: string;
}

export function hasWrittenReportLeak(input: WrittenReportLeakScanInput): boolean {
  const { detector } = input;
  return (
    detector.scan(input.json).leaked ||
    detector.scan(input.markdown).leaked ||
    detector.scan(input.summary).leaked ||
    detector.scan(input.paths.json).leaked ||
    detector.scan(input.paths.markdown).leaked ||
    detector.scan(input.artifactJson).leaked ||
    detector.scan(input.artifactMarkdown).leaked
  );
}

export async function defaultReportArtifactReader(filePath: string): Promise<string> {
  return readFile(filePath, "utf8");
}

export async function readWrittenReportArtifacts(
  paths: WrittenReportPaths,
  reader: ReportArtifactReader,
): Promise<{ readonly json: string; readonly markdown: string }> {
  const [json, markdown] = await Promise.all([reader(paths.json), reader(paths.markdown)]);
  return { json, markdown };
}

export async function unlinkWrittenReportArtifacts(paths: WrittenReportPaths): Promise<void> {
  await unlink(paths.json).catch(() => undefined);
  await unlink(paths.markdown).catch(() => undefined);
}

export function createLeakFailedReport(input: {
  readonly buildReport: (leakDetected: boolean) => EvalReport;
  readonly detector: LeakDetector;
  readonly secrets: ExtractedSecrets;
}): EvalReport {
  const leakedReport = input.buildReport(true);
  const failedReport: EvalReport = { ...leakedReport, status: "failed" };
  const redactedReport = redactSecrets(failedReport, input.secrets) as EvalReport;
  if (
    input.detector.scan(renderReportJson(redactedReport)).leaked ||
    input.detector.scan(renderMarkdown(redactedReport)).leaked
  ) {
    throw new RealRuntimeError("report_leak_detected");
  }
  return redactedReport;
}

export function finishLeakFailure(input: {
  readonly buildReport: (leakDetected: boolean) => EvalReport;
  readonly detector: LeakDetector;
  readonly env: RealEvalEnv;
  readonly writeStderr: (text: string) => void;
}): { readonly exitCode: 1; readonly status: "failed"; readonly report: EvalReport } {
  const secrets = extractSecrets(secretValuesFromEnv(input.env));
  const redactedReport = createLeakFailedReport({
    buildReport: input.buildReport,
    detector: input.detector,
    secrets,
  });
  input.writeStderr(formatErrorLine(new RealRuntimeError("report_leak_detected")));
  return { exitCode: 1, status: "failed", report: redactedReport };
}
