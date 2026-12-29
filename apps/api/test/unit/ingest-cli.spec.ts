import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig, EnvSource } from "../../src/config/index.js";
import { resolveCorpusSourceDir } from "../../src/ingestion/index.js";
import { runIngestCli, type IngestCliRuntime } from "../../src/ingestion/ingest-cli.js";
import { ProviderError } from "../../src/providers/provider-error.js";

const tempDirs: string[] = [];
const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const REPO_CORPUS = path.join(REPO_ROOT, "corpus", "music-saas");
const FAILURE_MESSAGE = "Ingestion failed\n";

const VALID_ENV: EnvSource = {
  APP_ENV: "test",
  LLM_PROVIDER: "fake",
  EMBEDDINGS_PROVIDER: "fake",
  WEB_ORIGIN: "http://localhost:3000",
  DATABASE_URL: "postgresql://test_user:test_pass@127.0.0.1:5432/brief_a_tickets_test",
  DIRECT_URL: "postgresql://test_user:test_pass@127.0.0.1:5432/brief_a_tickets_test",
};

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-cli-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function capture() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    stdoutWriter: (text: string) => {
      stdout.push(text);
    },
    stderrWriter: (text: string) => {
      stderr.push(text);
    },
  };
}

describe("runIngestCli — success and argument forms", () => {
  it("prints only the validated JSON summary, resolves relative sources against the repo, and closes", async () => {
    const output = capture();
    const ingestSpy = vi.fn(async () => ({ documents: 4, chunks: 37 }));
    const closeSpy = vi.fn(async () => {});
    const createRuntime = vi.fn((config: AppConfig): IngestCliRuntime => {
      expect(config.appEnv).toBe("test");
      expect(config.ingestion).toEqual({ chunkSize: 321, chunkOverlap: 12 });
      return {
        service: { ingestCorpus: ingestSpy },
        close: closeSpy,
      };
    });

    const tempDir = makeTempDir();
    const originalCwd = process.cwd();
    let exitCode: number;
    try {
      process.chdir(tempDir);
      exitCode = await runIngestCli({
        argv: ["--source", "corpus/music-saas"],
        env: { ...VALID_ENV, CHUNK_SIZE: "321", CHUNK_OVERLAP: "12" },
        stdout: output.stdoutWriter,
        stderr: output.stderrWriter,
        createRuntime,
      });
    } finally {
      process.chdir(originalCwd);
    }

    expect(exitCode).toBe(0);
    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(ingestSpy).toHaveBeenCalledTimes(1);
    expect(ingestSpy).toHaveBeenCalledWith(REPO_CORPUS);
    expect(ingestSpy).toHaveBeenCalledWith(resolveCorpusSourceDir("corpus/music-saas"));
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(output.stdout).toEqual(['{"documents":4,"chunks":37}\n']);
    expect(output.stderr).toEqual([]);
  });

  it("accepts --source=<path> and emits the same safe summary", async () => {
    const output = capture();
    const ingestSpy = vi.fn(async () => ({ documents: 2, chunks: 3 }));
    const closeSpy = vi.fn(async () => {});
    const createRuntime = vi.fn((): IngestCliRuntime => ({
      service: { ingestCorpus: ingestSpy },
      close: closeSpy,
    }));

    const exitCode = await runIngestCli({
      argv: ["--source=corpus/music-saas"],
      env: VALID_ENV,
      stdout: output.stdoutWriter,
      stderr: output.stderrWriter,
      createRuntime,
    });

    expect(exitCode).toBe(0);
    expect(ingestSpy).toHaveBeenCalledWith(REPO_CORPUS);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(output.stdout).toEqual(['{"documents":2,"chunks":3}\n']);
    expect(output.stderr).toEqual([]);
  });
});

describe("runIngestCli — invalid arguments and configuration", () => {
  it("rejects missing, unknown, duplicate, empty, and extra arguments without creating a runtime", async () => {
    const invalidArgvCases: readonly (readonly string[])[] = [
      [],
      ["--unknown"],
      ["--source"],
      ["--source", ""],
      ["--source", "   "],
      ["--source="],
      ["--source=   "],
      ["--source", "--unknown"],
      ["--source", "PATH_SENTINEL", "EXTRA_SENTINEL"],
      ["--source", "corpus/music-saas", "EXTRA_SENTINEL"],
      ["--source", "corpus/music-saas", "--source", "corpus/music-saas"],
      ["--source=corpus/music-saas", "--source=corpus/music-saas"],
      ["--source=corpus/music-saas", "EXTRA_SENTINEL"],
      ["--unknown", "SECRET_ARG_SENTINEL"],
    ];

    for (const argv of invalidArgvCases) {
      const output = capture();
      const createRuntime = vi.fn((): IngestCliRuntime => {
        throw new Error("runtime must not be created for invalid arguments");
      });

      const exitCode = await runIngestCli({
        argv,
        env: VALID_ENV,
        stdout: output.stdoutWriter,
        stderr: output.stderrWriter,
        createRuntime,
      });

      expect(exitCode, argv.join(" ")).toBe(1);
      expect(createRuntime, argv.join(" ")).not.toHaveBeenCalled();
      expect(output.stdout).toEqual([]);
      expect(output.stderr).toEqual([FAILURE_MESSAGE]);
      const combined = output.stderr.join("");
      for (const forbidden of [
        "SECRET_ARG_SENTINEL",
        "PATH_SENTINEL",
        "EXTRA_SENTINEL",
        "--source",
        "--unknown",
        "corpus/music-saas",
      ]) {
        expect(combined).not.toContain(forbidden);
      }
    }
  });

  it("hides invalid config details and secret values without creating a runtime", async () => {
    const invalidEnvironments: readonly EnvSource[] = [
      {
        ...VALID_ENV,
        OPENROUTER_API_KEY_DEMO: "SECRET_OPENROUTER_KEY_SENTINEL",
        ADMIN_INGEST_TOKEN: "SECRET_ADMIN_TOKEN_SENTINEL",
        DATABASE_URL:
          "postgresql://test_user:SECRET_DB_PASSWORD_SENTINEL@127.0.0.1:5432/SECRET_DB_NAME_SENTINEL",
        DIRECT_URL:
          "postgresql://test_user:SECRET_DB_PASSWORD_SENTINEL@127.0.0.1:5432/SECRET_DB_NAME_SENTINEL",
        CHUNK_SIZE: "10",
        CHUNK_OVERLAP: "10",
      },
      {
        ...VALID_ENV,
        APP_ENV: "production",
        LLM_PROVIDER: "fake",
        EMBEDDINGS_PROVIDER: "fake",
        ADMIN_INGEST_ENABLED: "true",
        ADMIN_INGEST_TOKEN: "SECRET_ADMIN_TOKEN_SENTINEL",
        OPENROUTER_API_KEY_DEMO: "SECRET_OPENROUTER_KEY_SENTINEL",
      },
    ];

    for (const env of invalidEnvironments) {
      const output = capture();
      const createRuntime = vi.fn((): IngestCliRuntime => {
        throw new Error("runtime must not be created for invalid configuration");
      });

      const exitCode = await runIngestCli({
        argv: ["--source", "corpus/music-saas"],
        env,
        stdout: output.stdoutWriter,
        stderr: output.stderrWriter,
        createRuntime,
      });

      expect(exitCode).toBe(1);
      expect(createRuntime).not.toHaveBeenCalled();
      expect(output.stdout).toEqual([]);
      expect(output.stderr).toEqual([FAILURE_MESSAGE]);
      const combined = output.stdout.join("") + output.stderr.join("");
      for (const forbidden of [
        "SECRET_OPENROUTER_KEY_SENTINEL",
        "SECRET_ADMIN_TOKEN_SENTINEL",
        "SECRET_DB_PASSWORD_SENTINEL",
        "SECRET_DB_NAME_SENTINEL",
        "postgresql://",
        "test_pass",
        "CHUNK_OVERLAP",
        "CHUNK_SIZE",
        "LLM_PROVIDER",
        "ADMIN_INGEST_TOKEN",
        "OPENROUTER_API_KEY_DEMO",
      ]) {
        expect(combined).not.toContain(forbidden);
      }
    }
  });
});

describe("runIngestCli — failures and cleanup", () => {
  it("prints only a static error on ingestion failure, hides sentinels, and still closes", async () => {
    const output = capture();
    const secrets =
      "SECRET_ERROR_SENTINEL /tmp/secret-path [0.123,0.456] token=SECRET_VECTOR_SENTINEL";
    const ingestSpy = vi.fn(async () => {
      throw new Error(secrets);
    });
    const closeSpy = vi.fn(async () => {});
    const createRuntime = vi.fn((): IngestCliRuntime => ({
      service: { ingestCorpus: ingestSpy },
      close: closeSpy,
    }));

    const exitCode = await runIngestCli({
      argv: ["--source", "corpus/music-saas"],
      env: VALID_ENV,
      stdout: output.stdoutWriter,
      stderr: output.stderrWriter,
      createRuntime,
    });

    expect(exitCode).toBe(1);
    expect(output.stdout).toEqual([]);
    expect(output.stderr).toEqual([FAILURE_MESSAGE]);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    const combined = output.stdout.join("") + output.stderr.join("");
    for (const forbidden of [
      "SECRET_ERROR_SENTINEL",
      "secret-path",
      "0.123",
      "0.456",
      "SECRET_VECTOR_SENTINEL",
      "Error",
      "stack",
      "corpus/music-saas",
      "postgresql://",
      "test_pass",
    ]) {
      expect(combined).not.toContain(forbidden);
    }
  });

  it("hides ProviderError type, reason, and message behind the static failure", async () => {
    const output = capture();
    const ingestSpy = vi.fn(async () => {
      throw new ProviderError("invalid_vector");
    });
    const closeSpy = vi.fn(async () => {});
    const createRuntime = vi.fn((): IngestCliRuntime => ({
      service: { ingestCorpus: ingestSpy },
      close: closeSpy,
    }));

    const exitCode = await runIngestCli({
      argv: ["--source", "corpus/music-saas"],
      env: VALID_ENV,
      stdout: output.stdoutWriter,
      stderr: output.stderrWriter,
      createRuntime,
    });

    expect(exitCode).toBe(1);
    expect(output.stdout).toEqual([]);
    expect(output.stderr).toEqual([FAILURE_MESSAGE]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    const combined = output.stdout.join("") + output.stderr.join("");
    for (const forbidden of ["ProviderError", "Provider error", "invalid_vector"]) {
      expect(combined).not.toContain(forbidden);
    }
  });

  it("suppresses the success line and exits 1 when closing fails", async () => {
    const output = capture();
    const ingestSpy = vi.fn(async () => ({ documents: 2, chunks: 3 }));
    const closeSpy = vi.fn(async () => {
      throw new Error("SECRET_CLOSE_SENTINEL /secret/db");
    });
    const createRuntime = vi.fn((): IngestCliRuntime => ({
      service: { ingestCorpus: ingestSpy },
      close: closeSpy,
    }));

    const exitCode = await runIngestCli({
      argv: ["--source", "corpus/music-saas"],
      env: VALID_ENV,
      stdout: output.stdoutWriter,
      stderr: output.stderrWriter,
      createRuntime,
    });

    expect(exitCode).toBe(1);
    expect(output.stdout).toEqual([]);
    expect(output.stderr).toEqual([FAILURE_MESSAGE]);
    expect(ingestSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    const combined = output.stdout.join("") + output.stderr.join("");
    expect(combined).not.toContain("documents");
    expect(combined).not.toContain("chunks");
    expect(combined).not.toContain("SECRET_CLOSE_SENTINEL");
    expect(combined).not.toContain("secret/db");
  });

  it("rejects an invalid summary without printing it and still closes", async () => {
    const output = capture();
    const ingestSpy = vi.fn(async () => ({ documents: -1, chunks: 2 }));
    const closeSpy = vi.fn(async () => {});
    const createRuntime = vi.fn((): IngestCliRuntime => ({
      service: { ingestCorpus: ingestSpy },
      close: closeSpy,
    }));

    const exitCode = await runIngestCli({
      argv: ["--source", "corpus/music-saas"],
      env: VALID_ENV,
      stdout: output.stdoutWriter,
      stderr: output.stderrWriter,
      createRuntime,
    });

    expect(exitCode).toBe(1);
    expect(output.stdout).toEqual([]);
    expect(output.stderr).toEqual([FAILURE_MESSAGE]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
