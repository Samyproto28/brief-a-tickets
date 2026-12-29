import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LOCAL_EMBEDDING_MANIFEST,
  ModelArtifactError,
  localEmbeddingModelCacheDir,
  resolveModelFilePath,
  verifyModelFile,
  type LocalModelFile,
  type LocalModelManifest,
  type ModelFileVerification,
} from "../src/embeddings/index.js";

const HUGGING_FACE_ORIGIN = "https://huggingface.co";
const MAX_REDIRECTS = 10;
const REQUEST_TIMEOUT_MS = 600_000;
const ALLOWED_HOST_SUFFIXES = [".huggingface.co", ".hf.co"] as const;
const ALLOWED_HOSTS = new Set(["huggingface.co", "hf.co"]);

export type FetchLike = (input: URL, init?: RequestInit) => Promise<Response>;

export interface FetchEmbeddingsModelOptions {
  readonly cacheDir?: string;
  readonly manifest?: LocalModelManifest;
  readonly fetchImpl?: FetchLike;
}

export interface FetchedModelFile extends ModelFileVerification {
  readonly downloaded: boolean;
}

export interface FetchEmbeddingsModelResult {
  readonly model: string;
  readonly revision: string;
  readonly license: string;
  readonly dimension: number;
  readonly quantization: string;
  readonly cacheDir: string;
  readonly files: readonly FetchedModelFile[];
}

export class ModelFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelFetchError";
  }
}

function encodePathSegments(value: string): string {
  return value
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function buildModelFileUrl(manifest: LocalModelManifest, file: LocalModelFile): URL {
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(manifest.model) || manifest.model.includes("..")) {
    throw new ModelFetchError("Invalid model id");
  }
  if (!/^[0-9a-f]{40}$/.test(manifest.revision)) {
    throw new ModelFetchError("Invalid pinned model revision");
  }
  const url = new URL(
    `${HUGGING_FACE_ORIGIN}/${encodePathSegments(manifest.model)}/resolve/${manifest.revision}/${encodePathSegments(file.path)}`,
  );
  if (!isAllowedHttpsUrl(url)) {
    throw new ModelFetchError("Invalid model artifact URL");
  }
  return url;
}

function isAllowedHttpsUrl(url: URL): boolean {
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return ALLOWED_HOSTS.has(host) || ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

async function discardResponseBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

async function fetchWithAllowedRedirects(initialUrl: URL, fetchImpl: FetchLike): Promise<Response> {
  let currentUrl = initialUrl;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method: "GET",
        redirect: "manual",
        headers: { "accept-encoding": "identity" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new ModelFetchError("Model artifact request failed");
    }

    if (response.status >= 300 && response.status <= 399) {
      const location = response.headers.get("location");
      await discardResponseBody(response);
      if (!location) {
        throw new ModelFetchError("Model artifact redirect is missing a location");
      }
      if (redirects === MAX_REDIRECTS) {
        throw new ModelFetchError("Too many model artifact redirects");
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        throw new ModelFetchError("Invalid model artifact redirect");
      }
      if (!isAllowedHttpsUrl(nextUrl)) {
        throw new ModelFetchError("Model artifact redirect target is not allowed");
      }
      currentUrl = nextUrl;
      continue;
    }

    if (response.status !== 200) {
      await discardResponseBody(response);
      throw new ModelFetchError(`Model artifact download failed with HTTP ${response.status}`);
    }
    return response;
  }
  throw new ModelFetchError("Too many model artifact redirects");
}

async function writeAll(handle: Awaited<ReturnType<typeof open>>, buffer: Buffer): Promise<void> {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset);
    if (bytesWritten <= 0) {
      throw new ModelFetchError("Model artifact write failed");
    }
    offset += bytesWritten;
  }
}

async function replaceFileAtomically(tempPath: string, destination: string): Promise<void> {
  try {
    await rename(tempPath, destination);
  } catch (error) {
    if (isNodeError(error) && (error.code === "EEXIST" || error.code === "EPERM")) {
      await rm(destination, { force: true });
      await rename(tempPath, destination);
      return;
    }
    throw error;
  }
}

async function downloadAndVerifyFile(options: {
  readonly file: LocalModelFile;
  readonly url: URL;
  readonly cacheDir: string;
  readonly fetchImpl: FetchLike;
}): Promise<void> {
  const { file, url, cacheDir, fetchImpl } = options;
  const destination = resolveModelFilePath(cacheDir, file.cachePath);
  await mkdir(path.dirname(destination), { recursive: true });
  const tempPath = path.join(
    path.dirname(destination),
    `.${path.basename(destination)}.${process.pid}.${randomUUID()}.tmp`,
  );

  const response = await fetchWithAllowedRedirects(url, fetchImpl);
  const body = response.body;
  if (body === null) {
    throw new ModelFetchError(`Model artifact response has no body: ${file.path}`);
  }

  const hash = createHash("sha256");
  let bytes = 0;
  const handle = await open(tempPath, "wx");
  try {
    const reader = body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      const chunk = Buffer.from(value);
      bytes += chunk.length;
      if (bytes > file.bytes) {
        await reader.cancel();
        throw new ModelFetchError(`Model artifact size mismatch: ${file.path}`);
      }
      hash.update(chunk);
      await writeAll(handle, chunk);
    }
    reader.releaseLock();
    await handle.sync();
    const digest = hash.digest("hex");
    if (bytes !== file.bytes) {
      throw new ModelFetchError(`Model artifact size mismatch: ${file.path}`);
    }
    if (digest !== file.sha256) {
      throw new ModelFetchError(`Model artifact SHA-256 mismatch: ${file.path}`);
    }
    await handle.close();
    await replaceFileAtomically(tempPath, destination);
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(tempPath, { force: true });
    if (error instanceof ModelFetchError) {
      throw error;
    }
    throw new ModelFetchError(`Model artifact download failed: ${file.path}`);
  }
}

async function existingFileIsValid(cacheDir: string, file: LocalModelFile): Promise<boolean> {
  try {
    await verifyModelFile(cacheDir, file);
    return true;
  } catch (error) {
    if (error instanceof ModelArtifactError) {
      return false;
    }
    throw error;
  }
}

export async function fetchEmbeddingsModel(
  options: FetchEmbeddingsModelOptions = {},
): Promise<FetchEmbeddingsModelResult> {
  const manifest = options.manifest ?? LOCAL_EMBEDDING_MANIFEST;
  const cacheDir = options.cacheDir ?? localEmbeddingModelCacheDir();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (manifest.files.length === 0) {
    throw new ModelFetchError("Model manifest has no files");
  }

  const seenPaths = new Set<string>();
  const seenCachePaths = new Set<string>();
  const planned: { file: LocalModelFile; url: URL }[] = [];
  for (const file of manifest.files) {
    if (seenPaths.has(file.path)) {
      throw new ModelFetchError("Model manifest contains duplicate file paths");
    }
    if (seenCachePaths.has(file.cachePath)) {
      throw new ModelFetchError("Model manifest contains duplicate cache paths");
    }
    seenPaths.add(file.path);
    seenCachePaths.add(file.cachePath);
    try {
      resolveModelFilePath(cacheDir, file.path);
      resolveModelFilePath(cacheDir, file.cachePath);
    } catch {
      throw new ModelFetchError("Invalid model artifact path");
    }
    planned.push({ file, url: buildModelFileUrl(manifest, file) });
  }

  const files: FetchedModelFile[] = [];
  for (const { file, url } of planned) {
    if (await existingFileIsValid(cacheDir, file)) {
      files.push({
        path: file.path,
        cachePath: file.cachePath,
        bytes: file.bytes,
        sha256: file.sha256,
        downloaded: false,
      });
      continue;
    }
    await downloadAndVerifyFile({ file, url, cacheDir, fetchImpl });
    try {
      await verifyModelFile(cacheDir, file);
    } catch {
      throw new ModelFetchError(`Model artifact verification failed: ${file.path}`);
    }
    files.push({
      path: file.path,
      cachePath: file.cachePath,
      bytes: file.bytes,
      sha256: file.sha256,
      downloaded: true,
    });
  }

  return {
    model: manifest.model,
    revision: manifest.revision,
    license: manifest.license,
    dimension: manifest.dimension,
    quantization: manifest.quantization,
    cacheDir,
    files,
  };
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  fetchEmbeddingsModel()
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    })
    .catch((error: unknown) => {
      const message =
        error instanceof ModelFetchError ? error.message : "Model artifact fetch failed";
      process.stderr.write(`${message}\n`);
      process.exitCode = 1;
    });
}
