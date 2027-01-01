import { GENERATION_DEFAULTS } from "@brief-a-tickets/api/eval";
import { RealEnvError, readRealEvalEnv, type RealEvalEnv } from "../config/real-env.js";
import { RealRuntimeError } from "../runner/real-errors.js";
import { RealArgsError, type RealArgsDefaults, type RealEvalArgs } from "./args.js";

export const CLI_ARGS_DEFAULTS: RealArgsDefaults = {
  chunkSize: GENERATION_DEFAULTS.chunkSize,
  topK: GENERATION_DEFAULTS.topK,
  model: GENERATION_DEFAULTS.llmModel,
};

export interface CliContext {
  readonly label: "evals:real" | "evals:preflight";
  readonly unexpectedMessage: string;
}

export interface CliInvocation<TArgs extends RealEvalArgs> {
  readonly args: TArgs;
  readonly env: RealEvalEnv;
}

export function parseCliInvocation<TArgs extends RealEvalArgs>(options: {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly parseArgs: (argv: readonly string[], defaults: RealArgsDefaults) => TArgs;
  readonly context: CliContext;
  readonly writeStderr: (text: string) => void;
}): CliInvocation<TArgs> | null {
  let args: TArgs;
  try {
    args = options.parseArgs(options.argv, CLI_ARGS_DEFAULTS);
  } catch (error) {
    options.writeStderr(formatCliErrorLine(options.context, error));
    return null;
  }

  let env: RealEvalEnv;
  try {
    env = readRealEvalEnv({ model: args.model, env: options.env });
  } catch (error) {
    options.writeStderr(formatCliErrorLine(options.context, error));
    return null;
  }
  return { args, env };
}

export function formatCliErrorLine(context: CliContext, error: unknown): string {
  if (
    error instanceof RealArgsError ||
    error instanceof RealEnvError ||
    error instanceof RealRuntimeError
  ) {
    return `${context.label} error [${error.code}]: ${error.message}\n`;
  }
  return formatUnexpectedCliErrorLine(context);
}

export function formatUnexpectedCliErrorLine(context: CliContext): string {
  return `${context.label} error [unexpected_failure]: ${context.unexpectedMessage}\n`;
}
