export type RealRuntimeErrorCode =
  | "invalid_arguments"
  | "pricing_model_mismatch"
  | "runtime_dependency_missing"
  | "holdout_invalid"
  | "dataset_invalid"
  | "local_model_preflight_failed"
  | "repository_initialization_failed"
  | "embeddings_initialization_failed"
  | "llm_initialization_failed"
  | "corpus_ingest_failed"
  | "repository_close_failed"
  | "report_write_failed"
  | "report_leak_detected"
  | "clock_invalid"
  | "unexpected_failure";

const REAL_RUNTIME_MESSAGES: Record<RealRuntimeErrorCode, string> = {
  invalid_arguments: "Real eval arguments are invalid",
  pricing_model_mismatch: "Resolved pricing model does not match the evaluated model",
  runtime_dependency_missing: "Required real eval runtime dependency is missing",
  holdout_invalid: "Holdout preflight failed",
  dataset_invalid: "Evaluation dataset preflight failed",
  local_model_preflight_failed: "Local embedding model preflight failed",
  repository_initialization_failed: "Evaluation repository could not be initialized",
  embeddings_initialization_failed: "Embedding provider could not be initialized",
  llm_initialization_failed: "LLM provider could not be initialized",
  corpus_ingest_failed: "Corpus ingestion failed",
  repository_close_failed: "Evaluation repository could not be closed",
  report_write_failed: "Evaluation report could not be written",
  report_leak_detected: "Evaluation report failed leak detection",
  clock_invalid: "Evaluation clock returned an invalid date",
  unexpected_failure: "Real eval failed unexpectedly",
};

export class RealRuntimeError extends Error {
  readonly code: RealRuntimeErrorCode;

  constructor(code: RealRuntimeErrorCode) {
    super(REAL_RUNTIME_MESSAGES[code]);
    this.name = "RealRuntimeError";
    this.code = code;
  }
}

export function formatErrorLine(error: RealRuntimeError): string {
  return `evals:real error [${error.code}]: ${error.message}\n`;
}
