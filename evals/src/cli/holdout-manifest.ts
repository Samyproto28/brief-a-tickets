import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  HoldoutValidationError,
  verifyHoldoutFiles,
  writeHoldoutManifest,
} from "../datasets/index.js";

export interface HoldoutCliOptions {
  readonly manifestPath?: string;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

export interface HoldoutCliResult {
  readonly exitCode: 0 | 1;
}

interface HoldoutCliArgs {
  readonly holdoutPath: string;
}

export async function runHoldoutWriteCli(
  argv: readonly string[],
  options: HoldoutCliOptions = {},
): Promise<HoldoutCliResult> {
  return executeHoldoutCli(argv, options, async (args) => {
    const manifest = await writeHoldoutManifest({
      holdoutPath: args.holdoutPath,
      ...(options.manifestPath !== undefined ? { manifestPath: options.manifestPath } : {}),
    });
    return `${JSON.stringify(manifest)}\n`;
  });
}

export async function runHoldoutVerifyCli(
  argv: readonly string[],
  options: HoldoutCliOptions = {},
): Promise<HoldoutCliResult> {
  return executeHoldoutCli(argv, options, async (args) => {
    await verifyHoldoutFiles({
      holdoutPath: args.holdoutPath,
      ...(options.manifestPath !== undefined ? { manifestPath: options.manifestPath } : {}),
    });
    return "Holdout manifest verified\n";
  });
}

async function executeHoldoutCli(
  argv: readonly string[],
  options: HoldoutCliOptions,
  action: (args: HoldoutCliArgs) => Promise<string>,
): Promise<HoldoutCliResult> {
  const writeStdout = options.stdout ?? ((text: string) => process.stdout.write(text));
  const writeStderr = options.stderr ?? ((text: string) => process.stderr.write(text));

  const args = parseHoldoutArgs(argv);
  if (args === null) {
    writeStderr("holdout error [invalid_arguments]: Invalid holdout command arguments\n");
    return { exitCode: 1 };
  }

  try {
    const output = await action(args);
    writeStdout(output);
    return { exitCode: 0 };
  } catch (error) {
    if (error instanceof HoldoutValidationError) {
      writeStderr(`holdout error [${error.code}]: ${error.message}\n`);
    } else {
      writeStderr("holdout error [unexpected_failure]: Holdout operation failed\n");
    }
    return { exitCode: 1 };
  }
}

function parseHoldoutArgs(argv: readonly string[]): HoldoutCliArgs | null {
  if (argv.length !== 2) {
    return null;
  }
  const [flag, value] = argv;
  if (flag !== "--holdout" || value === undefined) {
    return null;
  }
  if (value.trim().length === 0 || value.includes("\0") || value.startsWith("-")) {
    return null;
  }
  return { holdoutPath: value };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const command = argv[0];
  const args = argv.slice(1);

  if (command === "write") {
    const result = await runHoldoutWriteCli(args);
    process.exitCode = result.exitCode;
    return;
  }
  if (command === "verify") {
    const result = await runHoldoutVerifyCli(args);
    process.exitCode = result.exitCode;
    return;
  }

  process.stderr.write("holdout error [invalid_command]: Invalid holdout command\n");
  process.exitCode = 1;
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
    process.stderr.write("holdout error [unexpected_failure]: Holdout operation failed\n");
    process.exitCode = 1;
  });
}
