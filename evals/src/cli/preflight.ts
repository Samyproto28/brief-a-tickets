import path from "node:path";
import { fileURLToPath } from "node:url";
import { GENERATION_DEFAULTS, repoRootPath } from "@brief-a-tickets/api/eval";
import { RealEnvError, readRealEvalEnv, type RealEvalEnv } from "../config/real-env.js";
import {
  RealRuntimeError,
  preflightRealEval,
  type RealPreflightResult,
} from "../runner/real-runner.js";
import { RealArgsError, parseRealArgs, type RealEvalArgs } from "./args.js";

export interface PreflightCliOptions {
  readonly argv?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly repoRoot?: string;
  readonly manifestPath?: string;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

export interface PreflightCliResult {
  readonly exitCode: 0 | 1;
}

const UNEXPECTED_ERROR_LINE =
  "evals:preflight error [unexpected_failure]: Real eval preflight failed\n";

export async function runPreflightCli(
  options: PreflightCliOptions = {},
): Promise<PreflightCliResult> {
  const writeStdout = options.stdout ?? ((text: string) => process.stdout.write(text));
  const writeStderr = options.stderr ?? ((text: string) => process.stderr.write(text));

  let args: RealEvalArgs;
  try {
    args = parseRealArgs(options.argv ?? process.argv.slice(2), {
      chunkSize: GENERATION_DEFAULTS.chunkSize,
      topK: GENERATION_DEFAULTS.topK,
      model: GENERATION_DEFAULTS.llmModel,
    });
  } catch (error) {
    if (error instanceof RealArgsError) {
      writeStderr(`evals:preflight error [${error.code}]: ${error.message}\n`);
    } else {
      writeStderr(UNEXPECTED_ERROR_LINE);
    }
    return { exitCode: 1 };
  }

  let env: RealEvalEnv;
  try {
    env = readRealEvalEnv({ model: args.model, env: options.env ?? process.env });
  } catch (error) {
    if (error instanceof RealEnvError) {
      writeStderr(`evals:preflight error [${error.code}]: ${error.message}\n`);
    } else {
      writeStderr(UNEXPECTED_ERROR_LINE);
    }
    return { exitCode: 1 };
  }

  try {
    const result: RealPreflightResult = await preflightRealEval({
      args,
      env,
      repoRoot: options.repoRoot ?? repoRootPath(),
      ...(options.manifestPath !== undefined ? { holdoutManifestPath: options.manifestPath } : {}),
    });
    writeStdout(
      `evals:preflight ok set=${result.set} tasks=${result.taskCount} labelled=${result.labelledCount} injection=${result.injectionCount}\n`,
    );
    return { exitCode: 0 };
  } catch (error) {
    if (error instanceof RealRuntimeError) {
      writeStderr(`evals:preflight error [${error.code}]: ${error.message}\n`);
    } else {
      writeStderr(UNEXPECTED_ERROR_LINE);
    }
    return { exitCode: 1 };
  }
}

async function main(): Promise<void> {
  const result = await runPreflightCli();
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
    process.stderr.write(UNEXPECTED_ERROR_LINE);
    process.exitCode = 1;
  });
}
