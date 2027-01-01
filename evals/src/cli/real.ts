import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GENERATION_DEFAULTS,
  LazyLocalModelLoader,
  LocalEmbeddingsProvider,
  OpenRouterLlmProvider,
  createEvaluationRepository,
  createTransformersRuntimeFactory,
  repoRootPath,
  verifyLocalModelCache,
  type EmbeddingsProvider,
  type EvaluationRepositoryHandle,
  type LlmProvider,
  type OpenRouterLlmProviderOptions,
} from "@brief-a-tickets/api/eval";
import { createSystemClock, type Clock } from "../runner/clock.js";
import { RealRuntimeError, runRealEval } from "../runner/real-runner.js";
import { parseRealArgs } from "./args.js";
import {
  formatUnexpectedCliErrorLine,
  parseCliInvocation,
  type CliContext,
} from "./cli-context.js";

export interface RealCliOptions {
  readonly argv?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly clock?: Clock;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
  readonly repositoryHandleFactory?: (databaseUrl: string) => EvaluationRepositoryHandle;
  readonly embeddingsFactory?: () => EmbeddingsProvider;
  readonly llmProviderFactory?: (options: OpenRouterLlmProviderOptions) => LlmProvider;
  readonly localModelVerifier?: () => Promise<void>;
  readonly repoRoot?: string;
  readonly reportsDir?: string;
  readonly corpusSourceDir?: string;
  readonly holdoutManifestPath?: string;
  readonly readReportFile?: (filePath: string) => Promise<string>;
}

export interface RealCliResult {
  readonly exitCode: 0 | 1;
}

const CLI_CONTEXT: CliContext = {
  label: "evals:real",
  unexpectedMessage: "Real eval failed",
};

export async function runRealCli(options: RealCliOptions = {}): Promise<RealCliResult> {
  const writeStdout = options.stdout ?? ((text: string) => process.stdout.write(text));
  const writeStderr = options.stderr ?? ((text: string) => process.stderr.write(text));

  const invocation = parseCliInvocation({
    argv: options.argv ?? process.argv.slice(2),
    env: options.env ?? process.env,
    parseArgs: parseRealArgs,
    context: CLI_CONTEXT,
    writeStderr,
  });
  if (invocation === null) {
    return { exitCode: 1 };
  }
  const { args, env } = invocation;

  try {
    const result = await runRealEval({
      args,
      env,
      clock: options.clock ?? createSystemClock(),
      repoRoot: options.repoRoot ?? repoRootPath(),
      repositoryHandleFactory:
        options.repositoryHandleFactory ??
        ((databaseUrl) => createEvaluationRepository(databaseUrl)),
      embeddingsFactory:
        options.embeddingsFactory ??
        (() =>
          new LocalEmbeddingsProvider(
            new LazyLocalModelLoader(createTransformersRuntimeFactory()),
            { timeoutMs: GENERATION_DEFAULTS.embeddingsTimeoutMs },
          )),
      llmProviderFactory:
        options.llmProviderFactory ??
        ((providerOptions) => new OpenRouterLlmProvider(providerOptions)),
      localModelVerifier:
        options.localModelVerifier ??
        (async () => {
          await verifyLocalModelCache();
        }),
      ...(options.holdoutManifestPath !== undefined
        ? { holdoutManifestPath: options.holdoutManifestPath }
        : {}),
      ...(options.corpusSourceDir !== undefined
        ? { corpusSourceDir: options.corpusSourceDir }
        : {}),
      ...(options.reportsDir !== undefined ? { reportsDir: options.reportsDir } : {}),
      ...(options.readReportFile !== undefined ? { readReportFile: options.readReportFile } : {}),
      stdout: writeStdout,
      stderr: writeStderr,
    });
    return { exitCode: result.exitCode };
  } catch (error) {
    if (!(error instanceof RealRuntimeError)) {
      writeStderr(formatUnexpectedCliErrorLine(CLI_CONTEXT));
    }
    return { exitCode: 1 };
  }
}

async function main(): Promise<void> {
  const result = await runRealCli();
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
