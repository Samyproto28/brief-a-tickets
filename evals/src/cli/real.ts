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
import { RealEnvError, readRealEvalEnv, type RealEvalEnv } from "../config/real-env.js";
import { createSystemClock, type Clock } from "../runner/clock.js";
import { RealRuntimeError, runRealEval } from "../runner/real-runner.js";
import { RealArgsError, parseRealArgs, type RealEvalArgs } from "./args.js";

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
}

export interface RealCliResult {
  readonly exitCode: 0 | 1;
}

const UNEXPECTED_ERROR_LINE = "evals:real error [unexpected_failure]: Real eval failed\n";

export async function runRealCli(options: RealCliOptions = {}): Promise<RealCliResult> {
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
      writeStderr(`evals:real error [${error.code}]: ${error.message}\n`);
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
      writeStderr(`evals:real error [${error.code}]: ${error.message}\n`);
    } else {
      writeStderr(UNEXPECTED_ERROR_LINE);
    }
    return { exitCode: 1 };
  }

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
      stdout: writeStdout,
      stderr: writeStderr,
    });
    return { exitCode: result.exitCode };
  } catch (error) {
    if (!(error instanceof RealRuntimeError)) {
      writeStderr(UNEXPECTED_ERROR_LINE);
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
    process.stderr.write(UNEXPECTED_ERROR_LINE);
    process.exitCode = 1;
  });
}
