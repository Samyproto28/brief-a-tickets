import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LazyLocalModelLoader,
  LOCAL_EMBEDDING_ARCHITECTURE,
  LOCAL_EMBEDDING_MANIFEST,
  LOCAL_EMBEDDING_POOLING,
  LOCAL_MODEL_SESSION_OPTIONS,
  LocalEmbeddingsProvider,
  ProviderError,
  createTransformersRuntimeFactory,
  localEmbeddingModelCacheDir,
  type LocalModelFile,
  type LocalModelRuntime,
} from "./index.js";

export const BENCHMARK_MAX_PEAK_RSS_MB = 400;
export const BENCHMARK_MAX_LOAD_AND_FIRST_EMBED_MS = 30_000;
const MB_BYTES = 1024 * 1024;
const NORM_TOLERANCE = 1e-3;
const DETERMINISM_TOLERANCE = 1e-4;
const BENCHMARK_QUERY = "consulta de prueba sobre liquidación de regalías musicales";
const BENCHMARK_PASSAGE = "documento de prueba sobre carga de lanzamientos y catálogo de artistas";

export interface MemorySample {
  readonly rssBytes: number;
  readonly vmHwmBytes: number | null;
}

export interface BenchmarkBudgetInput {
  readonly peakRssBytes: number;
  readonly loadAndFirstEmbeddingMs: number;
}

export interface BenchmarkBudgetResult {
  readonly passed: boolean;
  readonly peakRssMb: number;
  readonly rssPassed: boolean;
  readonly loadPassed: boolean;
}

export interface BenchmarkFileDigest {
  readonly path: string;
  readonly cachePath: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface BenchmarkResult {
  readonly model: string;
  readonly revision: string;
  readonly architecture: string;
  readonly pooling: string;
  readonly dimension: number;
  readonly quantization: string;
  readonly sessionOptions: typeof LOCAL_MODEL_SESSION_OPTIONS;
  readonly license: string;
  readonly hashesVerified: boolean;
  readonly files: readonly BenchmarkFileDigest[];
  readonly baselineProcessRssMb: number;
  readonly peakRssMb: number;
  readonly peakRssBytes: number;
  readonly vmHwmMb: number | null;
  readonly processRssMb: number;
  readonly memorySource: string;
  readonly loadAndFirstEmbeddingMs: number;
  readonly dimensionVerified: boolean;
  readonly normalizedL2: boolean;
  readonly noPrefixesVerified: boolean;
  readonly deterministic: boolean;
  readonly thresholds: {
    readonly maxPeakRssMb: number;
    readonly maxLoadAndFirstEmbeddingMs: number;
  };
  readonly passed: boolean;
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function parseProcVmHwmBytes(statusText: string): number | null {
  const match = /^VmHWM:\s+(\d+)\s+kB$/m.exec(statusText);
  if (!match?.[1]) {
    return null;
  }
  const kb = Number(match[1]);
  return Number.isFinite(kb) ? kb * 1024 : null;
}

export async function readOsMemory(): Promise<MemorySample> {
  const rssBytes = process.memoryUsage().rss;
  let vmHwmBytes: number | null = null;
  try {
    const statusText = await readFile("/proc/self/status", "utf8");
    vmHwmBytes = parseProcVmHwmBytes(statusText);
  } catch {
    vmHwmBytes = null;
  }
  return { rssBytes, vmHwmBytes };
}

export function evaluateBenchmarkBudget(input: BenchmarkBudgetInput): BenchmarkBudgetResult {
  const rssPassed = input.peakRssBytes <= BENCHMARK_MAX_PEAK_RSS_MB * MB_BYTES;
  const loadPassed = input.loadAndFirstEmbeddingMs <= BENCHMARK_MAX_LOAD_AND_FIRST_EMBED_MS;
  return {
    passed: rssPassed && loadPassed,
    peakRssMb: roundTo(input.peakRssBytes / MB_BYTES, 2),
    rssPassed,
    loadPassed,
  };
}

function l2Norm(vector: readonly number[]): number {
  let sum = 0;
  for (const value of vector) {
    sum += value * value;
  }
  return Math.sqrt(sum);
}

function isUnitNorm(vector: readonly number[]): boolean {
  return Math.abs(l2Norm(vector) - 1) <= NORM_TOLERANCE;
}

function maxAbsDiff(left: readonly number[], right: readonly number[]): number {
  if (left.length !== right.length) {
    return Number.POSITIVE_INFINITY;
  }
  let max = 0;
  for (let index = 0; index < left.length; index += 1) {
    const difference = Math.abs((left[index] ?? 0) - (right[index] ?? 0));
    if (difference > max) {
      max = difference;
    }
  }
  return max;
}

export function verifyNoPrefixes(
  calls: readonly (readonly string[])[],
  query: string,
  passage: string,
): boolean {
  const expected = [query, passage, query] as const;
  return (
    calls.length === expected.length &&
    expected.every((input, index) => {
      const received = calls[index]?.[0];
      return (
        calls[index]?.length === 1 &&
        received === input &&
        received !== undefined &&
        !received.startsWith("query: ") &&
        !received.startsWith("passage: ")
      );
    })
  );
}

function wrapRuntimeForCallCapture(inner: LocalModelRuntime, calls: string[][]): LocalModelRuntime {
  return {
    async embed(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
      calls.push([...texts]);
      return inner.embed(texts);
    },
  };
}

export async function runBenchmark(): Promise<BenchmarkResult> {
  const cacheDir = localEmbeddingModelCacheDir();
  const manifest = LOCAL_EMBEDDING_MANIFEST;
  const calls: string[][] = [];
  const createRuntime = createTransformersRuntimeFactory(cacheDir, manifest);
  const loader = new LazyLocalModelLoader(async () =>
    wrapRuntimeForCallCapture(await createRuntime(), calls),
  );
  const provider = new LocalEmbeddingsProvider(loader);

  const baseline = await readOsMemory();
  const startedAt = performance.now();
  const firstQuery = await provider.embedQuery(BENCHMARK_QUERY);
  const loadAndFirstEmbeddingMs = performance.now() - startedAt;

  const passageVectors = await provider.embedDocuments([BENCHMARK_PASSAGE]);
  const firstPassage = passageVectors[0];
  if (firstPassage === undefined) {
    throw new ProviderError("invalid_vector");
  }
  const secondQuery = await provider.embedQuery(BENCHMARK_QUERY);

  const dimensionVerified =
    firstQuery.length === manifest.dimension &&
    firstPassage.length === manifest.dimension &&
    secondQuery.length === manifest.dimension;
  const normalizedL2 =
    isUnitNorm(firstQuery) && isUnitNorm(firstPassage) && isUnitNorm(secondQuery);
  const noPrefixesVerified = verifyNoPrefixes(calls, BENCHMARK_QUERY, BENCHMARK_PASSAGE);
  const deterministic = maxAbsDiff(firstQuery, secondQuery) <= DETERMINISM_TOLERANCE;

  const memory = await readOsMemory();
  const peakRssBytes = Math.max(memory.rssBytes, memory.vmHwmBytes ?? 0);
  const budget = evaluateBenchmarkBudget({ peakRssBytes, loadAndFirstEmbeddingMs });
  const passed =
    budget.passed && dimensionVerified && normalizedL2 && noPrefixesVerified && deterministic;

  const files: BenchmarkFileDigest[] = manifest.files.map((file: LocalModelFile) => ({
    path: file.path,
    cachePath: file.cachePath,
    sha256: file.sha256,
    bytes: file.bytes,
  }));

  return {
    model: manifest.model,
    revision: manifest.revision,
    architecture: LOCAL_EMBEDDING_ARCHITECTURE,
    pooling: LOCAL_EMBEDDING_POOLING,
    dimension: manifest.dimension,
    quantization: manifest.quantization,
    sessionOptions: LOCAL_MODEL_SESSION_OPTIONS,
    license: manifest.license,
    hashesVerified: true,
    files,
    baselineProcessRssMb: roundTo(baseline.rssBytes / MB_BYTES, 2),
    peakRssMb: budget.peakRssMb,
    peakRssBytes,
    vmHwmMb: memory.vmHwmBytes === null ? null : roundTo(memory.vmHwmBytes / MB_BYTES, 2),
    processRssMb: roundTo(memory.rssBytes / MB_BYTES, 2),
    memorySource:
      memory.vmHwmBytes === null ? "process.memoryUsage.rss" : "VmHWM+process.memoryUsage.rss",
    loadAndFirstEmbeddingMs: roundTo(loadAndFirstEmbeddingMs, 2),
    dimensionVerified,
    normalizedL2,
    noPrefixesVerified,
    deterministic,
    thresholds: {
      maxPeakRssMb: BENCHMARK_MAX_PEAK_RSS_MB,
      maxLoadAndFirstEmbeddingMs: BENCHMARK_MAX_LOAD_AND_FIRST_EMBED_MS,
    },
    passed,
  };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  runBenchmark()
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (!result.passed) {
        process.exitCode = 1;
      }
    })
    .catch((error: unknown) => {
      const reason = error instanceof ProviderError ? error.reason : "benchmark_failed";
      process.stderr.write(`Embeddings benchmark failed: ${reason}\n`);
      process.exitCode = 1;
    });
}
