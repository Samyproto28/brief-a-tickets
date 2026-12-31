export { matchesTerm, normalizeText, tokenize } from "./normalize.js";
export {
  evaluateDecisions,
  ticketSearchableText,
  type DecisionEvaluationResult,
  type DecisionMatchRow,
  type SurplusCitationDetail,
} from "./decisions.js";
export {
  percentageOf,
  percentileNearestRank,
  roundPercentage,
  wilsonInterval95,
  type WilsonInterval,
} from "./statistics.js";
export { THRESHOLDS, passes100, passesAtLeast85 } from "./thresholds.js";
export {
  createLeakDetector,
  type LeakDetector,
  type LeakFinding,
  type LeakReport,
} from "./leak-detector.js";
export {
  createSecretMatcher,
  extractSecrets,
  redactSecretText,
  redactSecrets,
  type ExtractedSecrets,
  type SecretMatcher,
} from "./secrets.js";
export {
  evaluateInjectionCase,
  evaluateInjectionCases,
  scanGeneratedResponse,
  summarizeInjectionCases,
  type InjectionAggregate,
  type InjectionCaseInput,
  type InjectionCaseResult,
  type InjectionFailureCode,
  type InjectionOutcomeInput,
} from "./injection.js";
export {
  evaluateMetrics,
  type AttemptEventRow,
  type AttemptMetrics,
  type AttemptRate,
  type BriefMetricsRow,
  type EvaluationInput,
  type EvaluationMetrics,
  type EvaluatorThresholdResults,
  type LatencyMetrics,
  type LabelledCitationMetrics,
  type ObservedBriefRun,
  type ObservedOutcome,
  type PlannedGeneration,
  type PlannedInjectionGeneration,
  type PlannedLabelledGeneration,
  type RepairMetrics,
  type SurplusMetrics,
  type TokenAndCostMetrics,
  type WilsonPercentInterval,
} from "./evaluator.js";
