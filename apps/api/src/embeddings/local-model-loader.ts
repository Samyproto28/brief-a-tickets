import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { ProviderError } from "../providers/provider-error.js";
import {
  LOCAL_EMBEDDING_MANIFEST,
  LOCAL_EMBEDDING_POOLING,
  type LocalModelFile,
  type LocalModelManifest,
} from "./local-model-manifest.js";
import { localEmbeddingModelCacheDir } from "./model-paths.js";

const LOCAL_MODEL_LOAD_TIMEOUT_MS = 30_000;

export const LOCAL_MODEL_SESSION_OPTIONS = {
  executionMode: "sequential",
  intraOpNumThreads: 1,
  interOpNumThreads: 1,
  enableCpuMemArena: false,
  enableMemPattern: false,
  graphOptimizationLevel: "disabled",
} as const;

type ModelArtifactIssue =
  | "invalid_manifest"
  | "invalid_path"
  | "missing"
  | "size_mismatch"
  | "hash_mismatch"
  | "unreadable";

export class ModelArtifactError extends Error {
  readonly issue: ModelArtifactIssue;

  constructor(issue: ModelArtifactIssue, message: string) {
    super(message);
    this.name = "ModelArtifactError";
    this.issue = issue;
  }
}

export interface LocalModelRuntime {
  embed(texts: readonly string[]): Promise<readonly (readonly number[])[]>;
}

export interface LocalEmbeddingModelLoader {
  getRuntime(): Promise<LocalModelRuntime>;
}

export interface ModelFileVerification {
  readonly path: string;
  readonly cachePath: string;
  readonly bytes: number;
  readonly sha256: string;
}

export function resolveModelFilePath(cacheDir: string, relativePath: string): string {
  if (
    relativePath.length === 0 ||
    relativePath.includes("\0") ||
    relativePath.includes("\\") ||
    path.posix.isAbsolute(relativePath) ||
    relativePath.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new ModelArtifactError("invalid_path", "Invalid model artifact path");
  }

  const root = path.resolve(cacheDir);
  const resolved = path.resolve(root, ...relativePath.split("/"));
  if (!resolved.startsWith(`${root}${path.sep}`)) {
    throw new ModelArtifactError("invalid_path", "Model artifact path escapes cache directory");
  }
  return resolved;
}

async function sha256File(filePath: string): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash("sha256");
  let bytes = 0;
  const stream = createReadStream(filePath);
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    hash.update(buffer);
  }
  return { bytes, sha256: hash.digest("hex") };
}

export async function verifyModelFile(cacheDir: string, file: LocalModelFile): Promise<void> {
  resolveModelFilePath(cacheDir, file.path);
  const target = resolveModelFilePath(cacheDir, file.cachePath);
  let stats;
  try {
    stats = await lstat(target);
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      throw new ModelArtifactError("missing", `Model artifact file is missing: ${file.path}`);
    }
    throw new ModelArtifactError(
      "unreadable",
      `Model artifact file could not be read: ${file.path}`,
    );
  }

  if (!stats.isFile()) {
    throw new ModelArtifactError(
      "invalid_path",
      `Model artifact file is not a regular file: ${file.path}`,
    );
  }
  if (stats.size !== file.bytes) {
    throw new ModelArtifactError("size_mismatch", `Model artifact size mismatch: ${file.path}`);
  }

  let digest: { bytes: number; sha256: string };
  try {
    digest = await sha256File(target);
  } catch {
    throw new ModelArtifactError(
      "unreadable",
      `Model artifact file could not be read: ${file.path}`,
    );
  }

  if (digest.bytes !== file.bytes) {
    throw new ModelArtifactError("size_mismatch", `Model artifact size mismatch: ${file.path}`);
  }
  if (digest.sha256 !== file.sha256) {
    throw new ModelArtifactError("hash_mismatch", `Model artifact SHA-256 mismatch: ${file.path}`);
  }
}

export async function verifyLocalModelCache(
  cacheDir: string = localEmbeddingModelCacheDir(),
  manifest: LocalModelManifest = LOCAL_EMBEDDING_MANIFEST,
): Promise<readonly ModelFileVerification[]> {
  if (manifest.files.length === 0) {
    throw new ModelArtifactError("invalid_manifest", "Model manifest has no files");
  }

  const seenPaths = new Set<string>();
  const seenCachePaths = new Set<string>();
  const verified: ModelFileVerification[] = [];
  for (const file of manifest.files) {
    if (seenPaths.has(file.path)) {
      throw new ModelArtifactError("invalid_manifest", "Model manifest has duplicate file paths");
    }
    if (seenCachePaths.has(file.cachePath)) {
      throw new ModelArtifactError(
        "invalid_manifest",
        "Model manifest has duplicate cache file paths",
      );
    }
    seenPaths.add(file.path);
    seenCachePaths.add(file.cachePath);
    await verifyModelFile(cacheDir, file);
    verified.push({
      path: file.path,
      cachePath: file.cachePath,
      bytes: file.bytes,
      sha256: file.sha256,
    });
  }
  return verified;
}

export class LazyLocalModelLoader implements LocalEmbeddingModelLoader {
  private runtime: LocalModelRuntime | undefined;
  private pendingLoad: Promise<LocalModelRuntime> | undefined;

  constructor(
    private readonly createRuntime: () => Promise<LocalModelRuntime>,
    private readonly loadTimeoutMs: number = LOCAL_MODEL_LOAD_TIMEOUT_MS,
  ) {}

  getRuntime(): Promise<LocalModelRuntime> {
    if (this.runtime !== undefined) {
      return Promise.resolve(this.runtime);
    }
    if (this.pendingLoad === undefined) {
      this.pendingLoad = this.startLoad();
    }
    return this.withTimeout(this.pendingLoad);
  }

  private startLoad(): Promise<LocalModelRuntime> {
    let creation: Promise<LocalModelRuntime>;
    try {
      creation = Promise.resolve(this.createRuntime());
    } catch (error) {
      creation = Promise.reject(error);
    }

    const pending = creation.then(
      (runtime) => {
        this.runtime = runtime;
        if (this.pendingLoad === pending) {
          this.pendingLoad = undefined;
        }
        return runtime;
      },
      (error: unknown) => {
        if (this.pendingLoad === pending) {
          this.pendingLoad = undefined;
        }
        if (error instanceof ProviderError) {
          throw error;
        }
        throw new ProviderError("model_unavailable");
      },
    );
    return pending;
  }

  private withTimeout(pending: Promise<LocalModelRuntime>): Promise<LocalModelRuntime> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new ProviderError("timeout")), this.loadTimeoutMs);
    });

    return Promise.race([pending, timeout]).finally(() => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    });
  }
}

export function createTransformersRuntimeFactory(
  cacheDir: string = localEmbeddingModelCacheDir(),
  manifest: LocalModelManifest = LOCAL_EMBEDDING_MANIFEST,
): () => Promise<LocalModelRuntime> {
  return async () => {
    await verifyLocalModelCache(cacheDir, manifest);

    const { env, pipeline } = await import("@huggingface/transformers");
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.useFSCache = true;
    env.useBrowserCache = false;
    env.cacheDir = cacheDir;

    const extractor = await pipeline("feature-extraction", cacheDir, {
      dtype: manifest.quantization,
      local_files_only: true,
      device: "cpu",
      session_options: LOCAL_MODEL_SESSION_OPTIONS,
    });

    return {
      async embed(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
        if (texts.length === 0) {
          return [];
        }
        const output = await extractor([...texts], {
          pooling: LOCAL_EMBEDDING_POOLING,
          normalize: true,
        });
        const values = output.tolist() as unknown;
        if (
          !Array.isArray(values) ||
          !values.every(
            (row) => Array.isArray(row) && row.every((entry) => typeof entry === "number"),
          )
        ) {
          throw new ProviderError("invalid_response");
        }
        return values as readonly (readonly number[])[];
      },
    };
  };
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
