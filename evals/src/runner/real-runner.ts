import { createLeakDetector } from "../metrics/index.js";
import type {
  RealEvalDeps,
  RealEvalResult,
  RealPreflightDeps,
  RealPreflightResult,
} from "./real-config.js";
import { formatErrorLine, RealRuntimeError } from "./real-errors.js";
import { runRealEvalInternal } from "./real-orchestration.js";
import { OutputCapture, secretValuesFromEnv } from "./real-report-safety.js";
import { loadTasks } from "./real-tasks.js";
import {
  assertPricingMatches,
  normalizeRepoRoot,
  runLocalModelVerifier,
  validateArgs,
} from "./real-validation.js";

export { RealRuntimeError, type RealRuntimeErrorCode } from "./real-errors.js";
export type {
  RealEvalDeps,
  RealEvalResult,
  RealPreflightDeps,
  RealPreflightResult,
} from "./real-config.js";

export async function preflightRealEval(deps: RealPreflightDeps): Promise<RealPreflightResult> {
  validateArgs(deps.args);
  assertPricingMatches(deps.args, deps.env);
  const repoRoot = normalizeRepoRoot(deps.repoRoot);
  const loaded = await loadTasks({
    args: deps.args,
    repoRoot,
    ...(deps.holdoutManifestPath !== undefined
      ? { holdoutManifestPath: deps.holdoutManifestPath }
      : {}),
  });
  if (deps.skipLocalModel !== true) {
    await runLocalModelVerifier(deps.localModelVerifier);
  }
  return {
    set: deps.args.set,
    taskCount: loaded.tasks.length,
    labelledCount: loaded.tasks.filter((task) => task.kind === "labelled").length,
    injectionCount: loaded.tasks.filter((task) => task.kind === "injection").length,
  };
}

export async function runRealEval(deps: RealEvalDeps): Promise<RealEvalResult> {
  const writeStdout = deps.stdout ?? ((text: string) => process.stdout.write(text));
  const writeStderr = deps.stderr ?? ((text: string) => process.stderr.write(text));
  const capture = new OutputCapture();
  const detector = createLeakDetector(secretValuesFromEnv(deps.env));

  try {
    const result = await runRealEvalInternal(
      deps,
      (text) => capture.writeStdout(text),
      (text) => capture.writeStderr(text),
      detector,
    );
    const scan = capture.flush(detector, { stdout: writeStdout, stderr: writeStderr });
    if (scan.leaked) {
      writeStderr(formatErrorLine(new RealRuntimeError("report_leak_detected")));
      return {
        ...result,
        exitCode: 1,
        status: "failed",
        report: { ...result.report, status: "failed" },
      };
    }
    return result;
  } catch (error) {
    const runtimeError =
      error instanceof RealRuntimeError ? error : new RealRuntimeError("unexpected_failure");
    capture.writeStderr(formatErrorLine(runtimeError));
    capture.flush(detector, { stdout: writeStdout, stderr: writeStderr });
    if (runtimeError === error) {
      throw error;
    }
    throw runtimeError;
  }
}
