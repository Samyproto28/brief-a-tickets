import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EMBEDDING_DIMENSION,
  LOCAL_EMBEDDING_LICENSE,
  LOCAL_EMBEDDING_MANIFEST,
  LOCAL_EMBEDDING_MODEL,
  LOCAL_EMBEDDING_ONNX_FILE,
  LOCAL_EMBEDDING_REVISION,
  LazyLocalModelLoader,
  LocalEmbeddingsProvider,
  PASSAGE_PREFIX,
  ProviderError,
  QUERY_PREFIX,
  createTransformersRuntimeFactory,
  resolveModelFilePath,
  verifyLocalModelCache,
  type LocalModelManifest,
  type LocalModelRuntime,
} from "../../src/embeddings/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "brief-a-tickets-embeddings-"));
  tempDirs.push(dir);
  return dir;
}

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function unitVector(): number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) => (index === 0 ? 1 : 0));
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("local embedding model manifest", () => {
  it("pins the real model revision, files, hashes, sizes, dimension, quantization and license", () => {
    expect(LOCAL_EMBEDDING_MODEL).toBe("Xenova/multilingual-e5-small");
    expect(LOCAL_EMBEDDING_MANIFEST.model).toBe(LOCAL_EMBEDDING_MODEL);
    expect(LOCAL_EMBEDDING_REVISION).toMatch(/^[0-9a-f]{40}$/);
    expect(LOCAL_EMBEDDING_MANIFEST.revision).toBe(LOCAL_EMBEDDING_REVISION);
    expect(LOCAL_EMBEDDING_MANIFEST.dimension).toBe(384);
    expect(LOCAL_EMBEDDING_MANIFEST.quantization).toBe("q8");
    expect(LOCAL_EMBEDDING_LICENSE).toBe("MIT");
    expect(LOCAL_EMBEDDING_MANIFEST.license).toBe("MIT");

    const paths = LOCAL_EMBEDDING_MANIFEST.files.map((file) => file.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toEqual(
      expect.arrayContaining([
        "config.json",
        "onnx/model_quantized.onnx",
        "special_tokens_map.json",
        "tokenizer.json",
        "tokenizer_config.json",
      ]),
    );

    for (const file of LOCAL_EMBEDDING_MANIFEST.files) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isInteger(file.bytes)).toBe(true);
      expect(file.bytes).toBeGreaterThan(0);
      const cacheRoot = makeTempDir();
      expect(resolveModelFilePath(cacheRoot, file.path).startsWith(cacheRoot)).toBe(true);
    }

    const onnx = LOCAL_EMBEDDING_MANIFEST.files.find(
      (file) => file.path === LOCAL_EMBEDDING_ONNX_FILE,
    );
    expect(onnx).toEqual({
      path: "onnx/model_quantized.onnx",
      sha256: "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193",
      bytes: 118308185,
    });
  });

  it("rejects model paths outside the cache root", () => {
    const cacheRoot = makeTempDir();
    for (const badPath of ["", "../escape", "/etc/passwd", "a/../../escape", "a\\b", "./a"]) {
      expect(() => resolveModelFilePath(cacheRoot, badPath)).toThrowError(
        "Invalid model artifact path",
      );
    }
  });
});

describe("local model cache verification", () => {
  function fixtureManifest(dir: string): LocalModelManifest {
    const config = Buffer.from('{"hidden_size":384}');
    const onnx = Buffer.from("fixture-onnx-q8");
    mkdirSync(join(dir, "onnx"), { recursive: true });
    writeFileSync(join(dir, "config.json"), config);
    writeFileSync(join(dir, "onnx/model_quantized.onnx"), onnx);
    return {
      model: LOCAL_EMBEDDING_MODEL,
      revision: "a".repeat(40),
      license: "MIT",
      quantization: "q8",
      dimension: 384,
      files: [
        { path: "config.json", sha256: sha256(config), bytes: config.length },
        { path: "onnx/model_quantized.onnx", sha256: sha256(onnx), bytes: onnx.length },
      ],
    };
  }

  it("accepts a complete cache that matches sizes and SHA-256 values", async () => {
    const dir = makeTempDir();
    const manifest = fixtureManifest(dir);
    const verified = await verifyLocalModelCache(dir, manifest);
    expect(verified).toEqual([
      { path: "config.json", bytes: manifest.files[0]?.bytes, sha256: manifest.files[0]?.sha256 },
      {
        path: "onnx/model_quantized.onnx",
        bytes: manifest.files[1]?.bytes,
        sha256: manifest.files[1]?.sha256,
      },
    ]);
  });

  it("fails on missing, size-mismatched, hash-mismatched and symlinked files", async () => {
    let dir = makeTempDir();
    let manifest = fixtureManifest(dir);
    writeFileSync(join(dir, "config.json"), Buffer.from("tampered-size"));
    await expect(verifyLocalModelCache(dir, manifest)).rejects.toMatchObject({
      name: "ModelArtifactError",
      issue: "size_mismatch",
    });

    dir = makeTempDir();
    manifest = fixtureManifest(dir);
    const sameSizeTampering = Buffer.from('{"hidden_size":385}');
    writeFileSync(join(dir, "config.json"), sameSizeTampering);
    await expect(verifyLocalModelCache(dir, manifest)).rejects.toMatchObject({
      name: "ModelArtifactError",
      issue: "hash_mismatch",
    });

    dir = makeTempDir();
    manifest = fixtureManifest(dir);
    rmSync(join(dir, "onnx/model_quantized.onnx"));
    await expect(verifyLocalModelCache(dir, manifest)).rejects.toMatchObject({
      name: "ModelArtifactError",
      issue: "missing",
    });

    dir = makeTempDir();
    manifest = fixtureManifest(dir);
    const outside = join(tempDirs[0] ?? dir, "outside.json");
    writeFileSync(outside, Buffer.from('{"hidden_size":384}'));
    rmSync(join(dir, "config.json"));
    symlinkSync(outside, join(dir, "config.json"));
    await expect(verifyLocalModelCache(dir, manifest)).rejects.toMatchObject({
      name: "ModelArtifactError",
      issue: "invalid_path",
    });
  });
});

describe("LazyLocalModelLoader", () => {
  it("does not load at construction and memoizes one runtime for concurrent and later calls", async () => {
    const runtime: LocalModelRuntime = {
      embed: async (texts) => texts.map(() => unitVector()),
    };
    let calls = 0;
    const loader = new LazyLocalModelLoader(async () => {
      calls += 1;
      return runtime;
    });

    expect(calls).toBe(0);
    const [first, second] = await Promise.all([loader.getRuntime(), loader.getRuntime()]);
    expect(calls).toBe(1);
    expect(first).toBe(runtime);
    expect(second).toBe(runtime);
    expect(await loader.getRuntime()).toBe(runtime);
    expect(calls).toBe(1);
  });

  it("maps failures to a typed error and retries after a rejected load", async () => {
    const runtime: LocalModelRuntime = {
      embed: async (texts) => texts.map(() => unitVector()),
    };
    let attempts = 0;
    const loader = new LazyLocalModelLoader(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("SENSITIVE_INTERNAL_DETAIL");
      }
      return runtime;
    });

    await expect(loader.getRuntime()).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ProviderError &&
        error.reason === "model_unavailable" &&
        !error.message.includes("SENSITIVE_INTERNAL_DETAIL"),
    );
    expect(await loader.getRuntime()).toBe(runtime);
    expect(attempts).toBe(2);
  });

  it("fails with a timeout provider error when loading exceeds the load budget", async () => {
    const loader = new LazyLocalModelLoader(
      () => new Promise<LocalModelRuntime>(() => undefined),
      10,
    );
    await expect(loader.getRuntime()).rejects.toMatchObject({
      name: "ProviderError",
      reason: "timeout",
    });
  });
});

describe("LocalEmbeddingsProvider", () => {
  it("applies E5 query and passage prefixes and returns validated vectors", async () => {
    const calls: (readonly string[])[] = [];
    const loader = {
      getRuntime: async (): Promise<LocalModelRuntime> => ({
        embed: async (texts) => {
          calls.push([...texts]);
          return texts.map(() => unitVector());
        },
      }),
    };
    const provider = new LocalEmbeddingsProvider(loader);

    const query = await provider.embedQuery("liquidación de regalías");
    const documents = await provider.embedDocuments(["documento uno", "documento dos"]);

    expect(calls[0]).toEqual([`${QUERY_PREFIX}liquidación de regalías`]);
    expect(calls[1]).toEqual([`${PASSAGE_PREFIX}documento uno`, `${PASSAGE_PREFIX}documento dos`]);
    expect(query).toHaveLength(EMBEDDING_DIMENSION);
    expect(documents).toHaveLength(2);
    expect(documents[0]).toHaveLength(EMBEDDING_DIMENSION);
  });

  it("returns an empty list for empty documents without loading the model", async () => {
    let loaded = false;
    const provider = new LocalEmbeddingsProvider({
      getRuntime: async () => {
        loaded = true;
        throw new Error("should not load");
      },
    });
    expect(await provider.embedDocuments([])).toEqual([]);
    expect(loaded).toBe(false);
  });

  it("rejects wrong dimensions, non-finite values and batch length mismatches", async () => {
    const makeProvider = (vector: readonly number[]): LocalEmbeddingsProvider =>
      new LocalEmbeddingsProvider({
        getRuntime: async () => ({ embed: async () => [vector] }),
      });

    await expect(makeProvider(unitVector().slice(0, 383)).embedQuery("x")).rejects.toMatchObject({
      name: "ProviderError",
      reason: "invalid_vector",
    });
    const infinite = unitVector();
    infinite[3] = Number.POSITIVE_INFINITY;
    await expect(makeProvider(infinite).embedQuery("x")).rejects.toMatchObject({
      name: "ProviderError",
      reason: "invalid_vector",
    });

    const provider = new LocalEmbeddingsProvider({
      getRuntime: async () => ({ embed: async () => [unitVector()] }),
    });
    await expect(provider.embedDocuments(["a", "b"])).rejects.toMatchObject({
      name: "ProviderError",
      reason: "invalid_vector",
    });
  });

  it("maps inference failures and timeouts to typed provider errors without leaking details", async () => {
    const failing = new LocalEmbeddingsProvider({
      getRuntime: async () => ({
        embed: async () => {
          throw new Error("SENSITIVE_RUNTIME_DETAIL");
        },
      }),
    });
    await expect(failing.embedQuery("x")).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ProviderError &&
        error.reason === "invalid_response" &&
        !error.message.includes("SENSITIVE_RUNTIME_DETAIL"),
    );

    const slow = new LocalEmbeddingsProvider(
      {
        getRuntime: async () => ({
          embed: () => new Promise<readonly (readonly number[])[]>(() => undefined),
        }),
      },
      { timeoutMs: 10 },
    );
    await expect(slow.embedQuery("x")).rejects.toMatchObject({
      name: "ProviderError",
      reason: "timeout",
    });
  });

  it("verifies the local cache before importing or loading the real runtime", async () => {
    const emptyCache = makeTempDir();
    const factory = createTransformersRuntimeFactory(emptyCache);
    await expect(factory()).rejects.toMatchObject({
      name: "ModelArtifactError",
      issue: "missing",
    });
  });
});
