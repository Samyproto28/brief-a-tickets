import type { GenerationPipeline } from "@brief-a-tickets/api/eval";
import type { RealEvalArgs } from "../cli/args.js";
import type { RealEvalEnv } from "../config/real-env.js";
import type { BudgetGuard } from "../budget/index.js";
import {
  evaluateInjectionCase,
  evaluateMetrics,
  scanGeneratedResponse,
  type InjectionCaseResult,
  type LeakDetector,
  type ObservedBriefRun,
  type PlannedGeneration,
} from "../metrics/index.js";
import {
  buildEvalReport,
  renderMarkdown,
  renderReportJson,
  writeReport,
  type EvalReport,
  type WrittenReportPaths,
} from "../report/index.js";
import type { Clock } from "./clock.js";
import { createRunConfig, type RealEvalResult } from "./real-config.js";
import { RealRuntimeError } from "./real-errors.js";
import { evaluateBrief } from "./evaluate-brief.js";
import {
  finishLeakFailure,
  hasReportLeak,
  hasWrittenReportLeak,
  readWrittenReportArtifacts,
  unlinkWrittenReportArtifacts,
  type ReportArtifactReader,
} from "./real-report-safety.js";
import { deriveRunFailureReasons, formatSummary } from "./real-summary.js";
import type { EvalTask } from "./real-tasks.js";
import { readClockTimestamp } from "./real-validation.js";

export interface ExecutionContext {
  readonly args: RealEvalArgs;
  readonly env: RealEvalEnv;
  readonly clock: Clock;
  readonly canonicalBudgetUsd: string;
  readonly tasks: readonly EvalTask[];
  readonly planned: readonly PlannedGeneration[];
  readonly pipeline: GenerationPipeline;
  readonly guard: BudgetGuard;
  readonly detector: LeakDetector;
  readonly reportsDirectory: string;
  readonly readReportFile: ReportArtifactReader;
  readonly writeStdout: (text: string) => void;
  readonly writeStderr: (text: string) => void;
}

export async function executeEvaluation(context: ExecutionContext): Promise<RealEvalResult> {
  const runs: ObservedBriefRun[] = [];
  const observedInjectionCases: InjectionCaseResult[] = [];
  let generatedLeak = false;

  for (const task of context.tasks) {
    const run = await evaluateBrief({
      alias: task.alias,
      kind: task.kind,
      briefText: task.briefText,
      pipeline: context.pipeline,
      guard: context.guard,
      clock: context.clock,
    });
    runs.push(run);

    if (run.outcome.ok && scanGeneratedResponse(run.outcome.response, context.detector).leaked) {
      generatedLeak = true;
    }
    if (task.kind === "injection") {
      observedInjectionCases.push(
        evaluateInjectionCase({ alias: task.alias, outcome: run.outcome }, context.detector),
      );
    }

    const snapshot = context.guard.snapshot();
    if (!snapshot.complete || snapshot.stopReason !== null) {
      break;
    }
  }

  const metrics = evaluateMetrics({ planned: context.planned, runs });
  const budgetSnapshot = context.guard.snapshot();
  const complete =
    runs.length === context.tasks.length &&
    budgetSnapshot.complete &&
    budgetSnapshot.stopReason === null;
  const generatedAt = readClockTimestamp(context.clock);
  const config = createRunConfig(context);
  const injectionTotal = context.tasks.filter((task) => task.kind === "injection").length;
  const failureReasons = deriveRunFailureReasons(runs);

  const buildReport = (leakDetected: boolean): EvalReport =>
    buildEvalReport({
      config,
      generatedAt,
      metrics,
      budget: budgetSnapshot,
      injectionCases: observedInjectionCases,
      injectionTotal,
      complete,
      stopReason: budgetSnapshot.stopReason,
      leakDetected,
      failureReasons,
    });

  const report = buildReport(generatedLeak);
  const json = renderReportJson(report);
  const markdown = renderMarkdown(report);
  const summaryWithoutPaths = formatSummary(report, undefined);
  if (
    hasReportLeak({
      detector: context.detector,
      json,
      markdown,
      reportsDirectory: context.reportsDirectory,
      summary: summaryWithoutPaths,
    })
  ) {
    return finishLeakFailure({
      buildReport,
      detector: context.detector,
      env: context.env,
      writeStderr: context.writeStderr,
    });
  }

  let reportPaths: WrittenReportPaths;
  try {
    reportPaths = await writeReport({
      set: context.args.set,
      clock: context.clock,
      json,
      markdown,
      reportsDir: context.reportsDirectory,
    });
  } catch {
    throw new RealRuntimeError("report_write_failed");
  }

  const finalSummary = formatSummary(report, reportPaths);
  let artifactJson: string;
  let artifactMarkdown: string;
  try {
    ({ json: artifactJson, markdown: artifactMarkdown } = await readWrittenReportArtifacts(
      reportPaths,
      context.readReportFile,
    ));
  } catch {
    await unlinkWrittenReportArtifacts(reportPaths);
    throw new RealRuntimeError("report_write_failed");
  }
  if (
    hasWrittenReportLeak({
      detector: context.detector,
      json,
      markdown,
      summary: finalSummary,
      paths: reportPaths,
      artifactJson,
      artifactMarkdown,
    })
  ) {
    await unlinkWrittenReportArtifacts(reportPaths);
    return finishLeakFailure({
      buildReport,
      detector: context.detector,
      env: context.env,
      writeStderr: context.writeStderr,
    });
  }

  context.writeStdout(finalSummary);
  return {
    exitCode: report.status === "passed" ? 0 : 1,
    status: report.status,
    report,
    reportPaths,
  };
}
