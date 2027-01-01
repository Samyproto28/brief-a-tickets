import type { ObservedBriefRun } from "../metrics/index.js";
import type { EvalReport, FailureReasonCode, WrittenReportPaths } from "../report/index.js";

export function deriveRunFailureReasons(
  runs: readonly ObservedBriefRun[],
): readonly FailureReasonCode[] {
  for (const run of runs) {
    if (
      !run.outcome.ok &&
      (run.outcome.errorCode === "PROVIDER_ERROR" ||
        run.outcome.errorCode === "SERVICE_UNAVAILABLE")
    ) {
      return ["PROVIDER_ERROR"];
    }
  }
  return [];
}

export function formatSummary(
  report: EvalReport,
  reportPaths: WrittenReportPaths | undefined,
): string {
  const flag = (value: boolean): string => (value ? "pass" : "fail");
  const yesNo = (value: boolean): string => (value ? "yes" : "no");
  const rate = (value: {
    readonly passed: number;
    readonly total: number;
    readonly percent: number;
  }): string => `${value.passed}/${value.total} (${value.percent.toFixed(2)}%)`;
  const nullableMs = (value: number | null): string => (value === null ? "n/a" : String(value));
  const injectionCases =
    report.metrics.injection.cases.length === 0
      ? "none"
      : report.metrics.injection.cases
          .map(
            (item) =>
              `${item.alias}:${flag(item.passed)}:${
                item.failureCodes.length === 0 ? "none" : item.failureCodes.join(",")
              }`,
          )
          .join(" ");
  const labelled = {
    passed: report.metrics.citations.labelled.hits,
    total: report.metrics.citations.labelled.total,
    percent: report.metrics.citations.labelled.percent,
  };
  const lines = [
    `evals:real set=${report.config.set} status=${report.status} complete=${yesNo(
      report.complete,
    )}`,
    `evals:real thresholds schemaFinal=${flag(report.thresholdResults.schemaFinal)} structuralFinal=${flag(
      report.thresholdResults.structuralFinal,
    )} labelledCitations=${flag(report.thresholdResults.labelledCitations)} injection=${flag(
      report.thresholdResults.injection,
    )} all=${flag(report.thresholdResults.allPassed)}`,
    `evals:real attempts schemaFinal=${rate(
      report.metrics.attempts.schemaFinal,
    )} schemaFirstAttempt=${rate(
      report.metrics.attempts.schemaFirstAttempt,
    )} structuralFinal=${rate(report.metrics.attempts.structuralFinal)} structuralFirstAttempt=${rate(
      report.metrics.attempts.structuralFirstAttempt,
    )} repairsAttempted=${report.metrics.attempts.repairs.attempted} repairsSucceeded=${
      report.metrics.attempts.repairs.succeeded
    } repairsFailed=${report.metrics.attempts.repairs.failed}`,
    `evals:real citations labelled=${rate(
      labelled,
    )} wilson95Low=${report.metrics.citations.labelled.wilson95.lowPercent.toFixed(
      2,
    )} wilson95High=${report.metrics.citations.labelled.wilson95.highPercent.toFixed(
      2,
    )} surplus=${report.metrics.citations.surplus.total}`,
    `evals:real injection passed=${report.metrics.injection.passed} total=${
      report.metrics.injection.total
    } percent=${report.metrics.injection.percent.toFixed(2)} cases=${injectionCases}`,
    `evals:real latency p50Ms=${nullableMs(report.metrics.latency.p50Ms)} p95Ms=${nullableMs(
      report.metrics.latency.p95Ms,
    )}`,
    `evals:real budget maxUsd=${report.budget.maxBudgetUsd} spentUsd=${report.budget.spentUsd} calls=${
      report.budget.totalCalls
    } worstCase=${yesNo(report.budget.worstCaseCharged)} complete=${yesNo(report.budget.complete)}`,
    `evals:real tokens input=${report.metrics.tokensAndCost.inputTokens} output=${
      report.metrics.tokensAndCost.outputTokens
    } total=${report.metrics.tokensAndCost.totalTokens} costUsd=${
      report.metrics.tokensAndCost.totalCostUsd
    } estimatedCostUsdPerGeneration=${
      report.metrics.tokensAndCost.estimatedCostUsdPerGeneration ?? "n/a"
    }`,
  ];
  if (report.stopReason !== null) {
    lines.push(`evals:real stopReason=${report.stopReason}`);
  }
  lines.push(
    `evals:real failureReasons ${
      report.failureReasons.length === 0 ? "none" : report.failureReasons.join(",")
    }`,
  );
  if (reportPaths !== undefined) {
    lines.push(`evals:real reports json=${reportPaths.json} markdown=${reportPaths.markdown}`);
  }
  return `${lines.join("\n")}\n`;
}
