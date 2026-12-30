import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ModelFetchError,
  buildModelFileUrl,
  fetchEmbeddingsModel,
  type FetchLike,
} from "../../scripts/fetch-embeddings-model.js";
import type { LocalModelManifest } from "../../src/embeddings/index.js";

const TEST_MODEL = "ibm-granite/granite-embedding-97m-multilingual-r2";
const TEST_REVISION = "a".repeat(40);

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "brief-a-tickets-fetch-"));
  tempDirs.push(dir);
  return dir;
}

function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function fixture(files: readonly { path: string; cachePath?: string; content: string }[]): {
  manifest: LocalModelManifest;
  payloads: Map<string, Buffer>;
} {
  const payloads = new Map<string, Buffer>();
  const manifestFiles = files.map(({ path, cachePath, content }) => {
    const buffer = Buffer.from(content);
    payloads.set(path, buffer);
    return { path, cachePath: cachePath ?? path, sha256: sha256(buffer), bytes: buffer.length };
  });
  return {
    manifest: {
      model: TEST_MODEL,
      revision: TEST_REVISION,
      license: "Apache-2.0",
      quantization: "q8",
      dimension: 384,
      files: manifestFiles,
    },
    payloads,
  };
}

interface FetchCall {
  readonly url: string;
  readonly redirect: RequestInit["redirect"];
  readonly acceptEncoding: string | null;
}

function fakeFetch(payloads: Map<string, Buffer>, calls: FetchCall[]): FetchLike {
  return async (url, init) => {
    const parsed = new URL(url.toString());
    calls.push({
      url: parsed.toString(),
      redirect: init?.redirect,
      acceptEncoding: new Headers(init?.headers).get("accept-encoding"),
    });
    const marker = `/resolve/${TEST_REVISION}/`;
    const markerIndex = parsed.pathname.indexOf(marker);
    const filePath =
      markerIndex === -1
        ? ""
        : decodeURIComponent(parsed.pathname.slice(markerIndex + marker.length));
    const body = payloads.get(filePath);
    if (!body) {
      return new Response("not found", { status: 404 });
    }
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: { "content-length": String(body.length) },
    });
  };
}

function cacheEntries(dir: string): string[] {
  return readdirSync(dir, { recursive: true }).map(String);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("fetchEmbeddingsModel", () => {
  it("downloads pinned HTTPS artifacts, verifies hashes, writes cachePath atomically and skips valid files", async () => {
    const { manifest, payloads } = fixture([
      { path: "config.json", content: '{"hidden_size":384}' },
      {
        path: "onnx/model_quint8_avx2.onnx",
        cachePath: "onnx/model_quantized.onnx",
        content: "fixture-onnx-q8-bytes",
      },
    ]);
    const cacheDir = makeTempDir();
    const calls: FetchCall[] = [];

    const first = await fetchEmbeddingsModel({
      cacheDir,
      manifest,
      fetchImpl: fakeFetch(payloads, calls),
    });

    expect(first.files).toMatchObject([
      {
        path: "config.json",
        cachePath: "config.json",
        downloaded: true,
      },
      {
        path: "onnx/model_quint8_avx2.onnx",
        cachePath: "onnx/model_quantized.onnx",
        downloaded: true,
      },
    ]);
    expect(readFileSync(join(cacheDir, "config.json"), "utf8")).toBe('{"hidden_size":384}');
    expect(readFileSync(join(cacheDir, "onnx/model_quantized.onnx"), "utf8")).toBe(
      "fixture-onnx-q8-bytes",
    );
    expect(existsSync(join(cacheDir, "onnx/model_quint8_avx2.onnx"))).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe(
      `https://huggingface.co/${TEST_MODEL}/resolve/${TEST_REVISION}/config.json`,
    );
    expect(calls[1]?.url).toBe(
      `https://huggingface.co/${TEST_MODEL}/resolve/${TEST_REVISION}/onnx/model_quint8_avx2.onnx`,
    );
    expect(calls.every((call) => call.redirect === "manual")).toBe(true);
    expect(calls.every((call) => call.acceptEncoding === "identity")).toBe(true);

    const secondCalls: FetchCall[] = [];
    const second = await fetchEmbeddingsModel({
      cacheDir,
      manifest,
      fetchImpl: fakeFetch(payloads, secondCalls),
    });
    expect(second.files.map((file) => file.downloaded)).toEqual([false, false]);
    expect(second.files.map((file) => file.path)).toEqual([
      "config.json",
      "onnx/model_quint8_avx2.onnx",
    ]);
    expect(second.files.map((file) => file.cachePath)).toEqual([
      "config.json",
      "onnx/model_quantized.onnx",
    ]);
    expect(secondCalls).toHaveLength(0);
  });

  it("re-downloads a corrupt existing file and replaces it atomically", async () => {
    const { manifest, payloads } = fixture([
      { path: "config.json", content: '{"hidden_size":384}' },
      {
        path: "onnx/model_quint8_avx2.onnx",
        cachePath: "onnx/model_quantized.onnx",
        content: "fixture-onnx-q8-bytes",
      },
    ]);
    const cacheDir = makeTempDir();
    await fetchEmbeddingsModel({ cacheDir, manifest, fetchImpl: fakeFetch(payloads, []) });
    writeFileSync(join(cacheDir, "config.json"), Buffer.from("corrupted!"));

    const calls: FetchCall[] = [];
    const result = await fetchEmbeddingsModel({
      cacheDir,
      manifest,
      fetchImpl: fakeFetch(payloads, calls),
    });

    expect(result.files.map((file) => file.downloaded)).toEqual([true, false]);
    expect(calls).toHaveLength(1);
    expect(readFileSync(join(cacheDir, "config.json"), "utf8")).toBe('{"hidden_size":384}');
    expect(readFileSync(join(cacheDir, "onnx/model_quantized.onnx"), "utf8")).toBe(
      "fixture-onnx-q8-bytes",
    );
  });

  it("fails and leaves no partial file when the downloaded SHA-256 does not match", async () => {
    const { manifest, payloads } = fixture([{ path: "config.json", content: "expected" }]);
    const cacheDir = makeTempDir();
    const tampered = new Map(payloads);
    tampered.set("config.json", Buffer.from("tampered"));

    await expect(
      fetchEmbeddingsModel({
        cacheDir,
        manifest,
        fetchImpl: fakeFetch(tampered, []),
      }),
    ).rejects.toBeInstanceOf(ModelFetchError);
    expect(existsSync(join(cacheDir, "config.json"))).toBe(false);
    expect(cacheEntries(cacheDir)).toEqual([]);
  });

  it("fails and leaves no partial file when the downloaded size does not match", async () => {
    const { manifest, payloads } = fixture([{ path: "config.json", content: "expected" }]);
    const tooLong = new Map(payloads);
    tooLong.set("config.json", Buffer.from("expected-plus-extra"));
    const cacheDir = makeTempDir();

    await expect(
      fetchEmbeddingsModel({
        cacheDir,
        manifest,
        fetchImpl: fakeFetch(tooLong, []),
      }),
    ).rejects.toThrowError("size mismatch");
    expect(existsSync(join(cacheDir, "config.json"))).toBe(false);
    expect(cacheEntries(cacheDir)).toEqual([]);
  });

  it("follows HTTPS redirects to allowed Hugging Face hosts and rejects others", async () => {
    const { manifest, payloads } = fixture([{ path: "config.json", content: "expected" }]);
    const cacheDir = makeTempDir();
    const seen: string[] = [];
    const redirectingFetch: FetchLike = async (url) => {
      seen.push(url.toString());
      if (seen.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://us.aws.cdn.hf.co/artifact.bin" },
        });
      }
      return new Response(new Uint8Array(payloads.get("config.json") ?? Buffer.alloc(0)), {
        status: 200,
      });
    };

    await fetchEmbeddingsModel({
      cacheDir,
      manifest,
      fetchImpl: redirectingFetch,
    });
    expect(seen).toEqual([
      `https://huggingface.co/${TEST_MODEL}/resolve/${TEST_REVISION}/config.json`,
      "https://us.aws.cdn.hf.co/artifact.bin",
    ]);
    expect(readFileSync(join(cacheDir, "config.json"), "utf8")).toBe("expected");

    const evilCacheDir = makeTempDir();
    const evilCalls: FetchCall[] = [];
    const evilFetch: FetchLike = async (url, init) => {
      evilCalls.push({
        url: url.toString(),
        redirect: init?.redirect,
        acceptEncoding: new Headers(init?.headers).get("accept-encoding"),
      });
      return new Response(null, {
        status: 302,
        headers: { location: "https://evil.example/artifact.bin" },
      });
    };
    await expect(
      fetchEmbeddingsModel({ cacheDir: evilCacheDir, manifest, fetchImpl: evilFetch }),
    ).rejects.toThrowError("redirect target is not allowed");
    expect(evilCalls).toHaveLength(1);
    expect(existsSync(join(evilCacheDir, "config.json"))).toBe(false);

    const httpFetch: FetchLike = async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://huggingface.co/artifact.bin" },
      });
    await expect(
      fetchEmbeddingsModel({ cacheDir: makeTempDir(), manifest, fetchImpl: httpFetch }),
    ).rejects.toThrowError("redirect target is not allowed");
  });

  it("rejects invalid source and cache paths, duplicate mappings and bad revisions before any network request", async () => {
    const { manifest, payloads } = fixture([{ path: "config.json", content: "expected" }]);
    const fakeFileSha = sha256(Buffer.from("x"));
    const validFile = {
      path: "config.json",
      cachePath: "config.json",
      sha256: fakeFileSha,
      bytes: 1,
    };

    const maliciousSource = {
      ...manifest,
      files: [{ path: "../escape.json", cachePath: "safe.json", sha256: fakeFileSha, bytes: 1 }],
    };
    const sourceCalls: FetchCall[] = [];
    await expect(
      fetchEmbeddingsModel({
        cacheDir: makeTempDir(),
        manifest: maliciousSource,
        fetchImpl: fakeFetch(payloads, sourceCalls),
      }),
    ).rejects.toThrowError("Invalid model artifact path");
    expect(sourceCalls).toHaveLength(0);

    const maliciousCache = {
      ...manifest,
      files: [
        validFile,
        { path: "safe.json", cachePath: "../escape.json", sha256: fakeFileSha, bytes: 1 },
      ],
    };
    const cacheCalls: FetchCall[] = [];
    await expect(
      fetchEmbeddingsModel({
        cacheDir: makeTempDir(),
        manifest: maliciousCache,
        fetchImpl: fakeFetch(payloads, cacheCalls),
      }),
    ).rejects.toThrowError("Invalid model artifact path");
    expect(cacheCalls).toHaveLength(0);

    const duplicateSource = {
      ...manifest,
      files: [validFile, { ...validFile, cachePath: "config-copy.json" }],
    };
    const duplicateSourceCalls: FetchCall[] = [];
    await expect(
      fetchEmbeddingsModel({
        cacheDir: makeTempDir(),
        manifest: duplicateSource,
        fetchImpl: fakeFetch(payloads, duplicateSourceCalls),
      }),
    ).rejects.toThrowError("duplicate file paths");
    expect(duplicateSourceCalls).toHaveLength(0);

    const duplicateCache = {
      ...manifest,
      files: [validFile, { ...validFile, path: "config-copy.json" }],
    };
    const duplicateCacheCalls: FetchCall[] = [];
    await expect(
      fetchEmbeddingsModel({
        cacheDir: makeTempDir(),
        manifest: duplicateCache,
        fetchImpl: fakeFetch(payloads, duplicateCacheCalls),
      }),
    ).rejects.toThrowError("duplicate cache paths");
    expect(duplicateCacheCalls).toHaveLength(0);

    expect(() =>
      buildModelFileUrl(
        { ...manifest, revision: "main" },
        { ...validFile, sha256: "0".repeat(64) },
      ),
    ).toThrowError("Invalid pinned model revision");
  });

  it("fails on non-200 responses without writing a file", async () => {
    const { manifest } = fixture([{ path: "config.json", content: "expected" }]);
    const cacheDir = makeTempDir();
    await expect(
      fetchEmbeddingsModel({
        cacheDir,
        manifest,
        fetchImpl: async () => new Response("missing", { status: 404 }),
      }),
    ).rejects.toThrowError("HTTP 404");
    expect(existsSync(join(cacheDir, "config.json"))).toBe(false);
  });
});
