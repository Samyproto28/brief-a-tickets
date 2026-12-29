import "reflect-metadata";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ingestSummarySchema, type IngestSummary } from "@brief-a-tickets/contracts";
import { parseConfig, type AppConfig, type EnvSource } from "../config/index.js";
import { LazyPrisma } from "../database/index.js";
import { createEmbeddingsProvider } from "../embeddings/index.js";
import { DocumentChunkRepository } from "../retrieval/index.js";
import { resolveCorpusSourceDir } from "./corpus-paths.js";
import { IngestionService } from "./ingestion.service.js";

const INGEST_FAILURE_MESSAGE = "Ingestion failed";

export interface IngestCliRuntime {
  readonly service: Pick<IngestionService, "ingestCorpus">;
  close(): Promise<void>;
}

export interface IngestCliOptions {
  readonly argv?: readonly string[];
  readonly env?: EnvSource;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
  readonly createRuntime?: (config: AppConfig) => IngestCliRuntime;
}

function createDefaultRuntime(config: AppConfig): IngestCliRuntime {
  const embeddings = createEmbeddingsProvider(config);
  const prisma = new LazyPrisma(config);
  const repository = new DocumentChunkRepository(prisma);
  const service = new IngestionService(embeddings, repository, {
    chunkSize: config.ingestion.chunkSize,
    chunkOverlap: config.ingestion.chunkOverlap,
  });
  return {
    service,
    close: () => prisma.onModuleDestroy(),
  };
}

function parseSourceArg(argv: readonly string[]): string {
  let rawSource: string | undefined;

  if (argv.length === 1) {
    const [argument] = argv;
    if (argument === undefined || !argument.startsWith("--source=")) {
      throw new Error("Invalid CLI arguments");
    }
    rawSource = argument.slice("--source=".length);
  } else if (argv.length === 2) {
    const [flag, value] = argv;
    if (flag !== "--source" || value === undefined) {
      throw new Error("Invalid CLI arguments");
    }
    rawSource = value;
  } else {
    throw new Error("Invalid CLI arguments");
  }

  if (rawSource.trim().length === 0 || rawSource.startsWith("-") || rawSource.includes("\0")) {
    throw new Error("Invalid CLI arguments");
  }

  return rawSource;
}

export async function runIngestCli(options: IngestCliOptions = {}): Promise<number> {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  const stdout =
    options.stdout ??
    ((text: string) => {
      process.stdout.write(text);
    });
  const stderr =
    options.stderr ??
    ((text: string) => {
      process.stderr.write(text);
    });
  const createRuntime = options.createRuntime ?? createDefaultRuntime;

  let runtime: IngestCliRuntime | undefined;
  let summary: IngestSummary | undefined;
  let failed = false;

  try {
    const source = parseSourceArg(argv);
    const sourceDir = resolveCorpusSourceDir(source);
    const config = parseConfig(env);
    runtime = createRuntime(config);
    summary = ingestSummarySchema.parse(await runtime.service.ingestCorpus(sourceDir));
  } catch {
    failed = true;
  } finally {
    if (runtime !== undefined) {
      try {
        await runtime.close();
      } catch {
        failed = true;
      }
    }
  }

  if (failed || summary === undefined) {
    stderr(`${INGEST_FAILURE_MESSAGE}\n`);
    return 1;
  }

  stdout(`${JSON.stringify(summary)}\n`);
  return 0;
}

function isDirectExecution(moduleUrl: string, entryPath: string | undefined): boolean {
  if (entryPath === undefined) {
    return false;
  }
  try {
    return path.resolve(entryPath) === fileURLToPath(moduleUrl);
  } catch {
    return false;
  }
}

if (isDirectExecution(import.meta.url, process.argv[1])) {
  void runIngestCli().then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    () => {
      process.stderr.write(`${INGEST_FAILURE_MESSAGE}\n`);
      process.exitCode = 1;
    },
  );
}
