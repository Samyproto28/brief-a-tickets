import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMBEDDING_DIMENSION,
  LOCAL_EMBEDDING_ARCHITECTURE,
  LOCAL_EMBEDDING_LICENSE,
  LOCAL_EMBEDDING_MANIFEST,
  LOCAL_EMBEDDING_MODEL,
  LOCAL_EMBEDDING_ONNX_CACHE_FILE,
  LOCAL_EMBEDDING_ONNX_FILE,
  LOCAL_EMBEDDING_POOLING,
  LOCAL_EMBEDDING_QUANTIZATION,
  LOCAL_EMBEDDING_REVISION,
  LazyLocalModelLoader,
  LocalEmbeddingsProvider,
  ProviderError,
  createTransformersRuntimeFactory,
  resolveModelFilePath,
  verifyLocalModelCache,
  type LocalModelManifest,
  type LocalModelRuntime,
} from "../../src/embeddings/index.js";
import { BOUNDARY_INVALID_VECTOR_FIXTURES } from "../helpers/embedding-vector-fixtures.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "brief-a-tickets-embeddings-"));
  tempDirs.push(dir);
  return dir;
}

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

const FLOAT32_MAX = 3.4028234663852886e38;

function unitVector(): number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) => (index === 0 ? 1 : 0));
}

function filledVector(value: number): number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, () => value);
}

function singleComponentVector(value: number): number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_component, index) =>
    index === 0 ? value : 0,
  );
}

function graniteLikeVector(): number[] {
  const raw = Array.from({ length: EMBEDDING_DIMENSION }, (_value, index) =>
    Math.sin((index + 1) * 0.37),
  );
  const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0));
  return raw.map((value) => value / norm);
}

function sparseVector(): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSION);
  vector[0] = 1;
  return vector;
}

function fixtureManifest(dir: string): LocalModelManifest {
  const config = Buffer.from('{"hidden_size":384}');
  const onnx = Buffer.from("fixture-onnx-q8");
  mkdirSync(join(dir, "onnx"), { recursive: true });
  writeFileSync(join(dir, "config.json"), config);
  writeFileSync(join(dir, "onnx/model_quantized.onnx"), onnx);
  return {
    model: LOCAL_EMBEDDING_MODEL,
    revision: "a".repeat(40),
    license: "Apache-2.0",
    quantization: "q8",
    dimension: 384,
    files: [
      {
        path: "config.json",
        cachePath: "config.json",
        sha256: sha256(config),
        bytes: config.length,
      },
      {
        path: "onnx/model_quint8_avx2.onnx",
        cachePath: "onnx/model_quantized.onnx",
        sha256: sha256(onnx),
        bytes: onnx.length,
      },
    ],
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("local embedding model manifest", () => {
  it("pins the Granite model revision, files, hashes, sizes, dimension, quantization, architecture, pooling and license", () => {
    expect(LOCAL_EMBEDDING_MODEL).toBe("ibm-granite/granite-embedding-97m-multilingual-r2");
    expect(LOCAL_EMBEDDING_MANIFEST.model).toBe(LOCAL_EMBEDDING_MODEL);
    expect(LOCAL_EMBEDDING_REVISION).toBe("d0638e6c9b1f30388df3fd3187951b547c422883");
    expect(LOCAL_EMBEDDING_MANIFEST.revision).toBe(LOCAL_EMBEDDING_REVISION);
    expect(LOCAL_EMBEDDING_MANIFEST.dimension).toBe(384);
    expect(LOCAL_EMBEDDING_QUANTIZATION).toBe("q8");
    expect(LOCAL_EMBEDDING_MANIFEST.quantization).toBe("q8");
    expect(LOCAL_EMBEDDING_LICENSE).toBe("Apache-2.0");
    expect(LOCAL_EMBEDDING_MANIFEST.license).toBe("Apache-2.0");
    expect(LOCAL_EMBEDDING_ARCHITECTURE).toBe("ModernBertModel");
    expect(LOCAL_EMBEDDING_POOLING).toBe("cls");
    expect(LOCAL_EMBEDDING_ONNX_FILE).toBe("onnx/model_quint8_avx2.onnx");
    expect(LOCAL_EMBEDDING_ONNX_CACHE_FILE).toBe("onnx/model_quantized.onnx");

    expect(LOCAL_EMBEDDING_MANIFEST.files).toEqual([
      {
        path: "1_Pooling/config.json",
        cachePath: "1_Pooling/config.json",
        sha256: "8bc5c9a40814fcf48d2fbe7cfeff4bee6736c3c2a823ba0ce098985c59d12ab7",
        bytes: 313,
      },
      {
        path: "config.json",
        cachePath: "config.json",
        sha256: "de948b0bdc6f356afad7a84b276d8dd7e7fe10fb9add1bb5e610621c28e41ebc",
        bytes: 1216,
      },
      {
        path: "config_sentence_transformers.json",
        cachePath: "config_sentence_transformers.json",
        sha256: "93a59cbc7d82a47a7148719d9b21c0f2f111121e495b3918143184f4cd0ea25e",
        bytes: 283,
      },
      {
        path: "onnx/model_quint8_avx2.onnx",
        cachePath: "onnx/model_quantized.onnx",
        sha256: "a6022dd8220ea6f6595562a1328ee216f4a94faa55362f2f4747c80f1e78772e",
        bytes: 98247878,
      },
      {
        path: "special_tokens_map.json",
        cachePath: "special_tokens_map.json",
        sha256: "013787ee251ff611722479197c00853b62113ad303cb0a36524231783c676c69",
        bytes: 871,
      },
      {
        path: "tokenizer.json",
        cachePath: "tokenizer.json",
        sha256: "4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f",
        bytes: 25301672,
      },
      {
        path: "tokenizer_config.json",
        cachePath: "tokenizer_config.json",
        sha256: "6ed69389e30a8ecabfce2f9ebcdf0c908b34056f24d994340f2f216521c057d5",
        bytes: 12860,
      },
    ]);

    const paths = LOCAL_EMBEDDING_MANIFEST.files.map((file) => file.path);
    const cachePaths = LOCAL_EMBEDDING_MANIFEST.files.map((file) => file.cachePath);
    expect(new Set(paths).size).toBe(7);
    expect(new Set(cachePaths).size).toBe(7);
    expect(paths).toContain("onnx/model_quint8_avx2.onnx");
    expect(cachePaths).toContain("onnx/model_quantized.onnx");

    for (const file of LOCAL_EMBEDDING_MANIFEST.files) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isInteger(file.bytes)).toBe(true);
      expect(file.bytes).toBeGreaterThan(0);
      const cacheRoot = makeTempDir();
      expect(resolveModelFilePath(cacheRoot, file.path).startsWith(cacheRoot)).toBe(true);
      expect(resolveModelFilePath(cacheRoot, file.cachePath).startsWith(cacheRoot)).toBe(true);
    }

    expect(LOCAL_EMBEDDING_MANIFEST.files.reduce((total, file) => total + file.bytes, 0)).toBe(
      123565093,
    );

    const onnx = LOCAL_EMBEDDING_MANIFEST.files.find(
      (file) => file.path === LOCAL_EMBEDDING_ONNX_FILE,
    );
    expect(onnx).toEqual({
      path: "onnx/model_quint8_avx2.onnx",
      cachePath: "onnx/model_quantized.onnx",
      sha256: "a6022dd8220ea6f6595562a1328ee216f4a94faa55362f2f4747c80f1e78772e",
      bytes: 98247878,
    });
  });

  it("rejects traversal in source paths and cache paths", async () => {
    const cacheRoot = makeTempDir();
    for (const badPath of ["", "../escape", "/etc/passwd", "a/../../escape", "a\\b", "./a"]) {
      expect(() => resolveModelFilePath(cacheRoot, badPath)).toThrowError(
        "Invalid model artifact path",
      );
    }

    const fileSha = "0".repeat(64);
    for (const file of [
      { path: "../escape.json", cachePath: "safe.json", sha256: fileSha, bytes: 1 },
      { path: "safe.json", cachePath: "../escape.json", sha256: fileSha, bytes: 1 },
    ]) {
      const manifest: LocalModelManifest = {
        model: LOCAL_EMBEDDING_MODEL,
        revision: LOCAL_EMBEDDING_REVISION,
        license: LOCAL_EMBEDDING_LICENSE,
        quantization: "q8",
        dimension: 384,
        files: [file],
      };
      await expect(verifyLocalModelCache(cacheRoot, manifest)).rejects.toMatchObject({
        name: "ModelArtifactError",
        issue: "invalid_path",
      });
    }
  });
});

describe("local model cache verification", () => {
  it("accepts a complete cache keyed by cachePath that matches sizes and SHA-256 values", async () => {
    const dir = makeTempDir();
    const manifest = fixtureManifest(dir);
    const verified = await verifyLocalModelCache(dir, manifest);
    expect(verified).toEqual([
      {
        path: "config.json",
        cachePath: "config.json",
        bytes: manifest.files[0]?.bytes,
        sha256: manifest.files[0]?.sha256,
      },
      {
        path: "onnx/model_quint8_avx2.onnx",
        cachePath: "onnx/model_quantized.onnx",
        bytes: manifest.files[1]?.bytes,
        sha256: manifest.files[1]?.sha256,
      },
    ]);
  });

  it("rejects duplicate source paths and duplicate cache paths", async () => {
    const config = Buffer.from('{"hidden_size":384}');
    const file = {
      path: "config.json",
      cachePath: "config.json",
      sha256: sha256(config),
      bytes: config.length,
    };
    const baseManifest = {
      model: LOCAL_EMBEDDING_MODEL,
      revision: LOCAL_EMBEDDING_REVISION,
      license: LOCAL_EMBEDDING_LICENSE,
      quantization: "q8" as const,
      dimension: 384 as const,
    };

    for (const files of [
      [file, file],
      [file, { ...file, path: "config-copy.json" }],
    ]) {
      const dir = makeTempDir();
      writeFileSync(join(dir, "config.json"), config);
      await expect(verifyLocalModelCache(dir, { ...baseManifest, files })).rejects.toMatchObject({
        name: "ModelArtifactError",
        issue: "invalid_manifest",
      });
    }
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

  it("keeps one in-flight load across timeouts instead of starting a second parallel load", async () => {
    const runtime: LocalModelRuntime = {
      embed: async (texts) => texts.map(() => unitVector()),
    };
    let starts = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    let resolveCreate: ((value: LocalModelRuntime) => void) | undefined;
    const loader = new LazyLocalModelLoader(() => {
      starts += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<LocalModelRuntime>((resolve) => {
        resolveCreate = (value) => {
          inFlight -= 1;
          resolve(value);
        };
      });
    }, 10);

    await expect(loader.getRuntime()).rejects.toMatchObject({
      name: "ProviderError",
      reason: "timeout",
    });
    await expect(loader.getRuntime()).rejects.toMatchObject({
      name: "ProviderError",
      reason: "timeout",
    });
    expect(starts).toBe(1);
    expect(maxInFlight).toBe(1);
    expect(resolveCreate).toBeDefined();

    const afterResolve = loader.getRuntime();
    resolveCreate?.(runtime);
    await expect(afterResolve).resolves.toBe(runtime);
    expect(await loader.getRuntime()).toBe(runtime);
    expect(starts).toBe(1);
    expect(maxInFlight).toBe(1);
    expect(inFlight).toBe(0);
  });

  it("clears a rejected in-flight load so a later call retries", async () => {
    const runtime: LocalModelRuntime = {
      embed: async (texts) => texts.map(() => unitVector()),
    };
    let attempts = 0;
    let rejectFirst: ((error: Error) => void) | undefined;
    const loader = new LazyLocalModelLoader(() => {
      attempts += 1;
      if (attempts === 1) {
        return new Promise<LocalModelRuntime>((_resolve, reject) => {
          rejectFirst = reject;
        });
      }
      return Promise.resolve(runtime);
    });

    const first = loader.getRuntime();
    const second = loader.getRuntime();
    rejectFirst?.(new Error("SENSITIVE_TIMEOUT_REJECTION"));
    await expect(first).rejects.toSatisfy(
      (error: unknown) => error instanceof ProviderError && error.reason === "model_unavailable",
    );
    await expect(second).rejects.toSatisfy(
      (error: unknown) => error instanceof ProviderError && error.reason === "model_unavailable",
    );
    expect(await loader.getRuntime()).toBe(runtime);
    expect(attempts).toBe(2);
  });
});

describe("LocalEmbeddingsProvider", () => {
  it("passes raw query and document text without E5 query or passage prefixes", async () => {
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

    expect(calls[0]).toEqual(["liquidación de regalías"]);
    expect(calls[1]).toEqual(["documento uno", "documento dos"]);
    for (const call of calls) {
      for (const text of call) {
        expect(text.startsWith("query: ")).toBe(false);
        expect(text.startsWith("passage: ")).toBe(false);
      }
    }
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

  it("rejects zero-norm vectors for queries and documents with invalid_vector", async () => {
    for (const zero of [
      Array.from({ length: EMBEDDING_DIMENSION }, () => 0),
      Array.from({ length: EMBEDDING_DIMENSION }, () => -0),
    ]) {
      const provider = new LocalEmbeddingsProvider({
        getRuntime: async () => ({ embed: async (texts) => texts.map(() => zero) }),
      });
      await expect(provider.embedQuery("consulta")).rejects.toMatchObject({
        name: "ProviderError",
        reason: "invalid_vector",
        message: "Provider error",
      });
      await expect(provider.embedDocuments(["documento"])).rejects.toMatchObject({
        name: "ProviderError",
        reason: "invalid_vector",
        message: "Provider error",
      });
    }
  });

  it("rejects non-float32-representable, underflowing and sparse vectors for queries and documents", async () => {
    const invalidVectors: readonly (readonly number[])[] = [
      filledVector(1e39),
      filledVector(1e308),
      filledVector(1e-50),
      filledVector(Number.MIN_VALUE),
      sparseVector(),
      filledVector(0),
    ];
    for (const vector of invalidVectors) {
      const provider = new LocalEmbeddingsProvider({
        getRuntime: async () => ({ embed: async (texts) => texts.map(() => vector) }),
      });
      await expect(provider.embedQuery("consulta")).rejects.toMatchObject({
        name: "ProviderError",
        reason: "invalid_vector",
        message: "Provider error",
      });
      await expect(provider.embedDocuments(["documento"])).rejects.toMatchObject({
        name: "ProviderError",
        reason: "invalid_vector",
        message: "Provider error",
      });
    }
  });

  it("rejects float32 cosine-degenerate norm vectors for queries and documents", async () => {
    const invalidVectors: readonly (readonly number[])[] = [
      filledVector(1e-45),
      filledVector(1e-25),
      filledVector(1e20),
      filledVector(FLOAT32_MAX),
      singleComponentVector(1e-45),
      singleComponentVector(1e-25),
      singleComponentVector(1e20),
      singleComponentVector(FLOAT32_MAX),
    ];
    for (const vector of invalidVectors) {
      const provider = new LocalEmbeddingsProvider({
        getRuntime: async () => ({ embed: async (texts) => texts.map(() => vector) }),
      });
      await expect(provider.embedQuery("consulta")).rejects.toMatchObject({
        name: "ProviderError",
        reason: "invalid_vector",
        message: "Provider error",
      });
      await expect(provider.embedDocuments(["documento"])).rejects.toMatchObject({
        name: "ProviderError",
        reason: "invalid_vector",
        message: "Provider error",
      });
    }
  });

  it.each(BOUNDARY_INVALID_VECTOR_FIXTURES)(
    "rejects R4-1 boundary vector $name for queries and documents",
    async ({ vector }) => {
      const provider = new LocalEmbeddingsProvider({
        getRuntime: async () => ({ embed: async (texts) => texts.map(() => vector()) }),
      });
      await expect(provider.embedQuery("consulta")).rejects.toMatchObject({
        name: "ProviderError",
        reason: "invalid_vector",
        message: "Provider error",
      });
      await expect(provider.embedDocuments(["documento"])).rejects.toMatchObject({
        name: "ProviderError",
        reason: "invalid_vector",
        message: "Provider error",
      });
    },
  );

  it("accepts unit and normalized Granite-like vectors for queries and documents", async () => {
    for (const vector of [unitVector(), graniteLikeVector()]) {
      const provider = new LocalEmbeddingsProvider({
        getRuntime: async () => ({ embed: async (texts) => texts.map(() => vector) }),
      });
      await expect(provider.embedQuery("consulta")).resolves.toEqual(vector);
      await expect(provider.embedDocuments(["documento uno", "documento dos"])).resolves.toEqual([
        vector,
        vector,
      ]);
    }
  });

  it("rejects sparse document batches returned by the runtime", async () => {
    const vectors = new Array<readonly number[]>(2);
    vectors[0] = unitVector();
    const provider = new LocalEmbeddingsProvider({
      getRuntime: async () => ({ embed: async () => vectors }),
    });
    await expect(provider.embedDocuments(["documento uno", "documento dos"])).rejects.toMatchObject(
      {
        name: "ProviderError",
        reason: "invalid_vector",
        message: "Provider error",
      },
    );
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

  it("returns 384 finite numbers for queries and document batches", async () => {
    const vector = Array.from(
      { length: EMBEDDING_DIMENSION },
      (_value, index) => (index + 1) / EMBEDDING_DIMENSION,
    );
    const provider = new LocalEmbeddingsProvider({
      getRuntime: async () => ({ embed: async (texts) => texts.map(() => vector) }),
    });

    const query = await provider.embedQuery("liquidación de regalías");
    const documents = await provider.embedDocuments(["documento uno", "documento dos"]);

    expect(query).toHaveLength(EMBEDDING_DIMENSION);
    expect(documents).toHaveLength(2);
    for (const result of [query, ...documents]) {
      expect(result).toHaveLength(EMBEDDING_DIMENSION);
      for (const value of result) {
        expect(typeof value).toBe("number");
        expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it("maps missing, size-mismatched and hash-mismatched cache artifacts to model_unavailable without network", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network should not be called");
    });
    try {
      for (const scenario of ["missing", "size_mismatch", "hash_mismatch"] as const) {
        const dir = makeTempDir();
        const manifest = fixtureManifest(dir);
        if (scenario === "missing") {
          rmSync(join(dir, "onnx/model_quantized.onnx"));
        } else if (scenario === "size_mismatch") {
          writeFileSync(join(dir, "config.json"), Buffer.from("tampered-size"));
        } else {
          writeFileSync(join(dir, "config.json"), Buffer.from('{"hidden_size":385}'));
        }
        const loader = new LazyLocalModelLoader(createTransformersRuntimeFactory(dir, manifest));
        const provider = new LocalEmbeddingsProvider(loader);

        await expect(provider.embedQuery("consulta")).rejects.toSatisfy(
          (error: unknown) =>
            error instanceof ProviderError &&
            error.reason === "model_unavailable" &&
            error.message === "Provider error" &&
            !error.message.includes("Model artifact") &&
            !error.message.includes(dir),
        );
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
