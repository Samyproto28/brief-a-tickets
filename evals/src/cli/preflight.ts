import path from "node:path";
import { fileURLToPath } from "node:url";
import { repoRootPath, verifyLocalModelCache } from "@brief-a-tickets/api/eval";
import { preflightRealEval, type RealPreflightResult } from "../runner/real-runner.js";
import { parsePreflightArgs } from "./args.js";
import {
  formatCliErrorLine,
  formatUnexpectedCliErrorLine,
  parseCliInvocation,
  type CliContext,
} from "./cli-context.js";

export interface PreflightCliOptions {
  readonly argv?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly repoRoot?: string;
  readonly manifestPath?: string;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
  readonly localModelVerifier?: () => Promise<void>;
}

export interface PreflightCliResult {
  readonly exitCode: 0 | 1;
}

const CLI_CONTEXT: CliContext = {
  label: "evals:preflight",
  unexpectedMessage: "Real eval preflight failed",
};

export async function runPreflightCli(
  options: PreflightCliOptions = {},
): Promise<PreflightCliResult> {
  const writeStdout = options.stdout ?? ((text: string) => process.stdout.write(text));
  const writeStderr = options.stderr ?? ((text: string) => process.stderr.write(text));

  const invocation = parseCliInvocation({
    argv: options.argv ?? process.argv.slice(2),
    env: options.env ?? process.env,
    parseArgs: parsePreflightArgs,
    context: CLI_CONTEXT,
    writeStderr,
  });
  if (invocation === null) {
    return { exitCode: 1 };
  }
  const { args, env } = invocation;
  const localModelVerifier = args.skipLocalModel
    ? undefined
    : (options.localModelVerifier ??
      (async () => {
        await verifyLocalModelCache();
      }));

  try {
    const result: RealPreflightResult = await preflightRealEval({
      args,
      env,
      repoRoot: options.repoRoot ?? repoRootPath(),
      ...(options.manifestPath !== undefined ? { holdoutManifestPath: options.manifestPath } : {}),
      ...(args.skipLocalModel ? { skipLocalModel: true } : {}),
      ...(localModelVerifier !== undefined ? { localModelVerifier } : {}),
    });
    writeStdout(
      `evals:preflight ok set=${result.set} tasks=${result.taskCount} labelled=${result.labelledCount} injection=${result.injectionCount}\n`,
    );
    return { exitCode: 0 };
  } catch (error) {
    writeStderr(formatCliErrorLine(CLI_CONTEXT, error));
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
    process.stderr.write(formatUnexpectedCliErrorLine(CLI_CONTEXT));
    process.exitCode = 1;
  });
}
