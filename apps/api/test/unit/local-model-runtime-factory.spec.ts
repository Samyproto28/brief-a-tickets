import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCAL_EMBEDDING_MODEL,
  LOCAL_MODEL_SESSION_OPTIONS,
  createTransformersRuntimeFactory,
  type LocalModelManifest,
} from "../../src/embeddings/index.js";

const transformersMock = vi.hoisted(() => {
  const env: {
    allowRemoteModels: boolean;
    allowLocalModels: boolean;
    useFSCache: boolean;
    useBrowserCache: boolean;
    cacheDir: string;
  } = {
    allowRemoteModels: true,
    allowLocalModels: false,
    useFSCache: false,
    useBrowserCache: true,
    cacheDir: "",
  };

  const extractor = vi.fn(async (texts: readonly string[], _options: unknown) => ({
    tolist: () => texts.map(() => [0.25, 0.75]),
  }));

  const pipeline = vi.fn(async (..._args: unknown[]) => extractor);

  return { env, extractor, pipeline };
});

vi.mock("@huggingface/transformers", () => ({
  env: transformersMock.env,
  pipeline: transformersMock.pipeline,
}));

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "brief-a-tickets-runtime-factory-"));
  tempDirs.push(dir);
  return dir;
}

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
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

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(transformersMock.env, {
    allowRemoteModels: true,
    allowLocalModels: false,
    useFSCache: false,
    useBrowserCache: true,
    cacheDir: "",
  });
});

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("createTransformersRuntimeFactory", () => {
  it("passes option A4 session_options to pipeline and configures the local cache env", async () => {
    const cacheDir = makeTempDir();
    const manifest = fixtureManifest(cacheDir);
    expect(existsSync(join(cacheDir, "onnx/model_quantized.onnx"))).toBe(true);
    expect(existsSync(join(cacheDir, "onnx/model_quint8_avx2.onnx"))).toBe(false);

    await createTransformersRuntimeFactory(cacheDir, manifest)();

    expect(LOCAL_MODEL_SESSION_OPTIONS).toEqual({
      executionMode: "sequential",
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
      enableCpuMemArena: false,
      enableMemPattern: false,
      graphOptimizationLevel: "disabled",
    });
    expect(transformersMock.pipeline).toHaveBeenCalledTimes(1);
    expect(transformersMock.pipeline).toHaveBeenCalledWith("feature-extraction", cacheDir, {
      dtype: "q8",
      local_files_only: true,
      device: "cpu",
      session_options: {
        executionMode: "sequential",
        intraOpNumThreads: 1,
        interOpNumThreads: 1,
        enableCpuMemArena: false,
        enableMemPattern: false,
        graphOptimizationLevel: "disabled",
      },
    });

    const pipelineOptions = transformersMock.pipeline.mock.calls[0]?.[2] as
      Record<string, unknown> | undefined;
    expect(pipelineOptions).not.toHaveProperty("graphOptimizationLevel");
    expect(transformersMock.env).toEqual({
      allowRemoteModels: false,
      allowLocalModels: true,
      useFSCache: true,
      useBrowserCache: false,
      cacheDir,
    });
  });

  it("runs the extractor with CLS pooling and normalization and returns its vectors", async () => {
    const cacheDir = makeTempDir();
    const manifest = fixtureManifest(cacheDir);

    const runtime = await createTransformersRuntimeFactory(cacheDir, manifest)();
    const vectors = await runtime.embed(["consulta", "documento"]);

    expect(transformersMock.extractor).toHaveBeenCalledTimes(1);
    expect(transformersMock.extractor).toHaveBeenCalledWith(["consulta", "documento"], {
      pooling: "cls",
      normalize: true,
    });
    expect(vectors).toEqual([
      [0.25, 0.75],
      [0.25, 0.75],
    ]);

    expect(await runtime.embed([])).toEqual([]);
    expect(transformersMock.extractor).toHaveBeenCalledTimes(1);
  });

  it("fails before calling pipeline for missing, size-mismatched and hash-mismatched cache artifacts without network", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network should not be called");
    });
    try {
      for (const scenario of ["missing", "size_mismatch", "hash_mismatch"] as const) {
        const cacheDir = makeTempDir();
        const manifest = fixtureManifest(cacheDir);
        if (scenario === "missing") {
          rmSync(join(cacheDir, "onnx/model_quantized.onnx"));
        } else if (scenario === "size_mismatch") {
          writeFileSync(join(cacheDir, "config.json"), Buffer.from("tampered-size"));
        } else {
          writeFileSync(join(cacheDir, "config.json"), Buffer.from('{"hidden_size":385}'));
        }

        await expect(createTransformersRuntimeFactory(cacheDir, manifest)()).rejects.toMatchObject({
          name: "ModelArtifactError",
          issue: scenario,
        });
        expect(transformersMock.pipeline).not.toHaveBeenCalled();
        expect(transformersMock.extractor).not.toHaveBeenCalled();
        expect(transformersMock.env.allowRemoteModels).toBe(true);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
