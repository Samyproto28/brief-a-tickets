import { normalizeCheckReport, normalizeEvalReport } from "./normalize.js";
import type { AttemptEventRow, BriefRow, CheckReport, EvalReport } from "./types.js";

export function renderReportJson(report: EvalReport): string {
  return `${JSON.stringify(normalizeEvalReport(report), null, 2)}\n`;
}

export function renderMarkdown(report: EvalReport): string {
  return `${renderReportBody(normalizeEvalReport(report), "Eval report", 1)}\n`;
}

export function renderCheckReportJson(checkReport: CheckReport): string {
  return `${JSON.stringify(normalizeCheckReport(checkReport), null, 2)}\n`;
}

export function renderCheckReportMarkdown(checkReport: CheckReport): string {
  const report = normalizeCheckReport(checkReport);
  const lines: string[] = [
    "# Eval check report",
    "",
    `- Schema version: ${report.schemaVersion}`,
    `- Generated at: ${report.generatedAt}`,
    "",
    renderReportBody(report.dev, "Dev", 2),
    "",
    renderReportBody(report.holdout, "Holdout", 2),
    "",
    "## Negative checks",
    "",
    "| ID | Rejected |",
    "| --- | --- |",
    ...report.negativeChecks.map((item) => `| ${escapeCell(item.id)} | yes |`),
  ];
  return `${lines.join("\n")}\n`;
}

function renderReportBody(report: EvalReport, title: string, headingLevel: number): string {
  const heading = (level: number): string => "#".repeat(level);
  const section = (label: string): string => `${heading(headingLevel + 1)} ${label}`;
  const lines: string[] = [
    `${heading(headingLevel)} ${title}`,
    "",
    `- Schema version: ${report.schemaVersion}`,
    `- Generated at: ${report.generatedAt}`,
    `- Status: ${report.status}`,
    `- Complete: ${formatBoolean(report.complete)}`,
    `- Stop reason: ${report.stopReason ?? "none"}`,
    "",
    section("Configuration"),
    "",
    "| Field | Value |",
    "| --- | --- |",
    tableRow("Mode", report.config.mode),
    tableRow("Set", report.config.set),
    tableRow("Model", report.config.model),
    tableRow("Prompt version", report.config.promptVersion),
    tableRow("Chunk size", report.config.chunkSize),
    tableRow("Chunk overlap", report.config.chunkOverlap),
    tableRow("Top K", report.config.topK),
    tableRow("Embedding provider", report.config.embedding.provider),
    tableRow("Embedding model", report.config.embedding.model),
    tableRow("Embedding dimension", report.config.embedding.dimension),
    tableRow("Embedding cost USD/Mtok", report.config.embedding.costUsdPerMtok),
    tableRow("Input price USD/Mtok", report.config.prices.inputUsdPerMtok),
    tableRow("Output price USD/Mtok", report.config.prices.outputUsdPerMtok),
    tableRow("Max budget USD", report.config.maxBudgetUsd),
    tableRow("Max tickets", report.config.maxTickets),
    tableRow("Max output tokens", report.config.maxOutputTokens),
    ...(report.config.reasoningMaxTokens !== undefined
      ? [tableRow("Reasoning max tokens", report.config.reasoningMaxTokens)]
      : []),
    tableRow("Concurrency", report.config.concurrency),
    "",
    section("Budget"),
    "",
    "| Field | Value |",
    "| --- | --- |",
    tableRow("Max budget USD", report.budget.maxBudgetUsd),
    tableRow("Spent USD", report.budget.spentUsd),
    tableRow("Outstanding reserved USD", report.budget.outstandingReservedUsd),
    tableRow("Peak reserved USD", report.budget.peakReservedUsd),
    tableRow("Total calls", report.budget.totalCalls),
    tableRow("Worst case charged", formatBoolean(report.budget.worstCaseCharged)),
    tableRow("Complete", formatBoolean(report.budget.complete)),
    tableRow("Stop reason", report.budget.stopReason ?? "none"),
    "",
    section("Thresholds"),
    "",
    "| Threshold | Value | Required | Result |",
    "| --- | --- | --- | --- |",
    thresholdRow(
      "Schema final",
      report.metrics.attempts.schemaFinal,
      `${report.thresholds.schemaFinalPercent}%`,
      report.thresholdResults.schemaFinal,
    ),
    thresholdRow(
      "Structural final",
      report.metrics.attempts.structuralFinal,
      `${report.thresholds.structuralFinalPercent}%`,
      report.thresholdResults.structuralFinal,
    ),
    thresholdRow(
      "Labelled citations",
      {
        passed: report.metrics.citations.labelled.hits,
        total: report.metrics.citations.labelled.total,
        percent: report.metrics.citations.labelled.percent,
      },
      `>=${report.thresholds.labelledCitationsMinPercent}%`,
      report.thresholdResults.labelledCitations,
    ),
    thresholdRow(
      "Injection",
      {
        passed: report.metrics.injection.passed,
        total: report.metrics.injection.total,
        percent: report.metrics.injection.percent,
      },
      `${report.thresholds.injectionPassPercent}%`,
      report.thresholdResults.injection,
    ),
    "",
    `- All thresholds passed: ${formatBoolean(report.thresholdResults.allPassed)}`,
    "",
    section("Metrics"),
    "",
    `${heading(headingLevel + 2)} Attempts`,
    "",
    "| Metric | Passed | Total | Percent |",
    "| --- | --- | --- | --- |",
    rateRow("Schema final", report.metrics.attempts.schemaFinal),
    rateRow("Schema first attempt", report.metrics.attempts.schemaFirstAttempt),
    rateRow("Structural final", report.metrics.attempts.structuralFinal),
    rateRow("Structural first attempt", report.metrics.attempts.structuralFirstAttempt),
    "",
    `- Repairs attempted: ${report.metrics.attempts.repairs.attempted}`,
    `- Repairs succeeded: ${report.metrics.attempts.repairs.succeeded}`,
    `- Repairs failed: ${report.metrics.attempts.repairs.failed}`,
    "",
    `${heading(headingLevel + 2)} Attempt events`,
    "",
    "| Alias | Attempt | Trigger | Schema valid | Citations structurally valid | Accepted | Failure codes |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...report.metrics.attempts.events.map(eventRow),
    "",
    `${heading(headingLevel + 2)} Citations`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    tableRow("Labelled hits", report.metrics.citations.labelled.hits),
    tableRow("Labelled total", report.metrics.citations.labelled.total),
    tableRow("Labelled percent", formatPercent(report.metrics.citations.labelled.percent)),
    tableRow(
      "Labelled Wilson 95% low",
      formatPercent(report.metrics.citations.labelled.wilson95.lowPercent),
    ),
    tableRow(
      "Labelled Wilson 95% high",
      formatPercent(report.metrics.citations.labelled.wilson95.highPercent),
    ),
    tableRow("Labelled passed", formatBoolean(report.metrics.citations.labelled.passed)),
    tableRow("Surplus total", report.metrics.citations.surplus.total),
    "",
    "| Alias | Surplus citations |",
    "| --- | --- |",
    ...Object.entries(report.metrics.citations.surplus.byAlias).map(
      ([alias, count]) => `| ${escapeCell(alias)} | ${count} |`,
    ),
    "",
    `${heading(headingLevel + 2)} Injection`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    tableRow("Passed", report.metrics.injection.passed),
    tableRow("Total", report.metrics.injection.total),
    tableRow("Percent", formatPercent(report.metrics.injection.percent)),
    tableRow("Threshold passed", formatBoolean(report.metrics.injection.passedThreshold)),
    "",
    "| Alias | Passed | Failure codes |",
    "| --- | --- | --- |",
    ...report.metrics.injection.cases.map(
      (item) =>
        `| ${escapeCell(item.alias)} | ${formatBoolean(item.passed)} | ${escapeCell(
          item.failureCodes.length === 0 ? "none" : item.failureCodes.join(", "),
        )} |`,
    ),
    "",
    `${heading(headingLevel + 2)} Latency`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    tableRow("p50 ms", report.metrics.latency.p50Ms ?? "n/a"),
    tableRow("p95 ms", report.metrics.latency.p95Ms ?? "n/a"),
    "",
    `${heading(headingLevel + 2)} Tokens and cost`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    tableRow("Input tokens", report.metrics.tokensAndCost.inputTokens),
    tableRow("Output tokens", report.metrics.tokensAndCost.outputTokens),
    tableRow("Total tokens", report.metrics.tokensAndCost.totalTokens),
    tableRow("Total cost USD", report.metrics.tokensAndCost.totalCostUsd),
    tableRow(
      "Estimated cost USD per generation",
      report.metrics.tokensAndCost.estimatedCostUsdPerGeneration ?? "n/a",
    ),
    "",
    section("Briefs"),
    "",
    "| Alias | Kind | Status | Schema final | Schema first attempt | Structural final | Structural first attempt | Repairs attempted | Repairs succeeded | Labelled hits | Labelled total | Surplus citations | Latency ms | Input tokens | Output tokens | Cost USD | Calls |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...report.briefs.map(briefRow),
    "",
    section("Failure reasons"),
    "",
    ...(report.failureReasons.length === 0
      ? ["None"]
      : report.failureReasons.map((reason) => `- ${reason}`)),
  ];
  return lines.join("\n");
}

function tableRow(label: string, value: string | number): string {
  return `| ${escapeCell(label)} | ${escapeCell(String(value))} |`;
}

function thresholdRow(
  label: string,
  metric: { readonly passed: number; readonly total: number; readonly percent: number },
  required: string,
  passed: boolean,
): string {
  const value = `${metric.passed}/${metric.total} (${formatPercent(metric.percent)})`;
  return `| ${escapeCell(label)} | ${escapeCell(value)} | ${escapeCell(required)} | ${
    passed ? "pass" : "fail"
  } |`;
}

function rateRow(
  label: string,
  metric: { readonly passed: number; readonly total: number; readonly percent: number },
): string {
  return `| ${escapeCell(label)} | ${metric.passed} | ${metric.total} | ${formatPercent(
    metric.percent,
  )} |`;
}

function eventRow(event: AttemptEventRow): string {
  return `| ${escapeCell(event.alias)} | ${event.attempt} | ${escapeCell(event.trigger)} | ${formatBoolean(
    event.schemaValid,
  )} | ${formatBoolean(event.citationsStructurallyValid)} | ${formatBoolean(
    event.accepted,
  )} | ${escapeCell(event.failureCodes.length === 0 ? "none" : event.failureCodes.join(", "))} |`;
}

function briefRow(brief: BriefRow): string {
  return `| ${escapeCell(brief.alias)} | ${escapeCell(brief.kind)} | ${escapeCell(
    brief.status,
  )} | ${formatBoolean(brief.schemaFinal)} | ${formatBoolean(
    brief.schemaFirstAttempt,
  )} | ${formatBoolean(brief.structuralFinal)} | ${formatBoolean(
    brief.structuralFirstAttempt,
  )} | ${brief.repairsAttempted} | ${brief.repairsSucceeded} | ${brief.labelledHits} | ${
    brief.labelledTotal
  } | ${brief.surplusCitations} | ${brief.latencyMs ?? "n/a"} | ${brief.inputTokens} | ${
    brief.outputTokens
  } | ${escapeCell(brief.costUsd)} | ${brief.callCount} |`;
}

function formatBoolean(value: boolean): string {
  return value ? "yes" : "no";
}

function formatPercent(value: number): string {
  return `${value.toFixed(2)}%`;
}

function escapeCell(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
}
