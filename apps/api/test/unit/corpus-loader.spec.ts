import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CorpusLoadError,
  defaultCorpusSourceDir,
  loadCorpus,
  repoRootPath,
  resolveCorpusSourceDir,
  resolveRepoPath,
  type CorpusDocument,
  type CorpusLoadFailureReason,
} from "../../src/ingestion/index.js";
import { resolveRepoPaths } from "../../src/ingestion/corpus-paths.js";

const tempDirs: string[] = [];
const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../../", import.meta.url)));

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-corpus-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function expectCorpusLoadError(
  action: () => Promise<unknown>,
  reason: CorpusLoadFailureReason,
  forbidden: readonly string[],
): Promise<CorpusLoadError> {
  try {
    await action();
  } catch (error) {
    expect(error).toBeInstanceOf(CorpusLoadError);
    if (!(error instanceof CorpusLoadError)) {
      throw error;
    }
    expect(error.name).toBe("CorpusLoadError");
    expect(error.reason).toBe(reason);
    expect(error.message.length).toBeGreaterThan(0);
    for (const sentinel of forbidden) {
      expect(error.message).not.toContain(sentinel);
    }
    expect(error.message).not.toMatch(/ENOENT|EACCES|ENOTDIR|TypeError|\/tmp|\/home/);
    return error;
  }
  throw new Error("Expected loadCorpus to reject");
}

describe("corpus path resolution", () => {
  it("resolves the API package root and repo root from src and dist module URLs", () => {
    const fromSrc = resolveRepoPaths(
      "file:///workspace/repo/apps/api/src/ingestion/corpus-paths.ts",
    );
    const fromDist = resolveRepoPaths(
      new URL("file:///workspace/repo/apps/api/dist/ingestion/corpus-paths.js"),
    );

    expect(fromSrc).toEqual({
      apiPackageRoot: "/workspace/repo/apps/api",
      repoRoot: "/workspace/repo",
    });
    expect(fromDist).toEqual(fromSrc);
  });

  it("exports repoRootPath and resolveRepoPath anchored to the repo root regardless of cwd", () => {
    expect(repoRootPath()).toBe(REPO_ROOT);
    expect(resolveRepoPath("corpus/music-saas")).toBe(path.join(REPO_ROOT, "corpus", "music-saas"));
    expect(resolveRepoPath("evals/../evals/briefs")).toBe(path.join(REPO_ROOT, "evals", "briefs"));

    const absolute = path.join(tmpdir(), "absolute-repo-target");
    expect(resolveRepoPath(absolute)).toBe(path.resolve(absolute));

    const tempDir = makeTempDir();
    const originalCwd = process.cwd();
    try {
      process.chdir(tempDir);
      expect(resolveRepoPath("corpus/music-saas")).toBe(
        path.join(REPO_ROOT, "corpus", "music-saas"),
      );
    } finally {
      process.chdir(originalCwd);
    }

    expect(() => resolveRepoPath("   ")).toThrow(RangeError);
    expect(() => resolveRepoPath("bad\0path")).toThrow(RangeError);
  });

  it("keeps CorpusDocument typed for loader consumers", async () => {
    const documents: readonly CorpusDocument[] = await loadCorpus(
      resolveRepoPath("corpus/music-saas"),
    );
    expect(documents.length).toBeGreaterThan(0);
    expect(Object.keys(documents[0] ?? {}).sort()).toEqual(["content", "source"]);
  });

  it("resolves the default Corpus and relative sources against the repo root regardless of cwd", () => {
    const defaultCorpus = path.join(REPO_ROOT, "corpus", "music-saas");
    expect(defaultCorpusSourceDir()).toBe(defaultCorpus);
    expect(resolveCorpusSourceDir("corpus/music-saas")).toBe(defaultCorpus);

    const tempDir = makeTempDir();
    const originalCwd = process.cwd();
    try {
      process.chdir(tempDir);
      expect(resolveCorpusSourceDir("corpus/music-saas")).toBe(defaultCorpus);
      expect(resolveCorpusSourceDir("corpus/./music-saas")).toBe(defaultCorpus);
    } finally {
      process.chdir(originalCwd);
    }

    const absolute = path.join(tempDir, "absolute-corpus");
    expect(resolveCorpusSourceDir(absolute)).toBe(absolute);
    expect(() => resolveCorpusSourceDir("   ")).toThrow(RangeError);
    expect(() => resolveCorpusSourceDir("bad\0path")).toThrow(RangeError);
  });
});

describe("loadCorpus", () => {
  it("loads only regular .md and .prisma files in codepoint-sorted order", async () => {
    const dir = makeTempDir();
    writeFileSync(path.join(dir, "zeta.md"), "# Zeta\nContenido zeta.\n");
    writeFileSync(path.join(dir, "Alpha.md"), "# Alpha\nContenido alfa.\n");
    writeFileSync(
      path.join(dir, "beta.prisma"),
      "// Esquema sintético de prueba\nmodel Beta {\n  id String @id\n}\n",
    );
    writeFileSync(path.join(dir, "área.md"), "# Área\nContenido con acento.\n");
    writeFileSync(path.join(dir, "ignored.txt"), "# Ignorado\n");
    writeFileSync(path.join(dir, "ignored.json"), "{}");
    writeFileSync(path.join(dir, "ignored.md.bak"), "# Backup\n");
    mkdirSync(path.join(dir, "dir.md"));
    mkdirSync(path.join(dir, "nested"));
    writeFileSync(path.join(dir, "nested", "child.md"), "# Hijo\nNo debe cargarse.\n");
    symlinkSync("zeta.md", path.join(dir, "link.md"));

    const documents = await loadCorpus(dir);

    expect(documents.map((document) => document.source)).toEqual([
      "Alpha.md",
      "beta.prisma",
      "zeta.md",
      "área.md",
    ]);
    expect(documents.map((document) => document.content.split("\n")[0])).toEqual([
      "# Alpha",
      "// Esquema sintético de prueba",
      "# Zeta",
      "# Área",
    ]);
    for (const document of documents) {
      expect(document.source.startsWith("/")).toBe(false);
      expect(document.source).not.toContain("..");
      expect(document.source).not.toContain("\\");
    }
  });

  it("loads the repo Corpus with normalized repo-relative POSIX sources", async () => {
    const documents = await loadCorpus(resolveCorpusSourceDir("corpus/music-saas"));

    expect(documents.map((document) => document.source)).toEqual([
      "corpus/music-saas/arquitectura.md",
      "corpus/music-saas/flujos.md",
      "corpus/music-saas/reglas-de-negocio.md",
      "corpus/music-saas/schema.prisma",
    ]);
    expect(documents[0]?.content).toContain("sintético");
    for (const document of documents) {
      expect(document.source.startsWith("/")).toBe(false);
      expect(document.source.includes("\\")).toBe(false);
      expect(document.source.split("/")).not.toContain("..");
      expect(document.content.includes("\r")).toBe(false);
      expect(document.content.startsWith("\uFEFF")).toBe(false);
      expect(document.content.trim().length).toBeGreaterThan(0);
    }
  });

  it("strips UTF-8 BOM, normalizes CRLF and CR to LF, and preserves accents", async () => {
    const dir = makeTempDir();
    writeFileSync(
      path.join(dir, "normalizado.md"),
      Buffer.from(
        "\uFEFF# Título\r\nSección con acentos: ñandú, canción y árbol.\rSalto final\r\n",
        "utf8",
      ),
    );

    const documents = await loadCorpus(dir);

    expect(documents).toEqual([
      {
        source: "normalizado.md",
        content: "# Título\nSección con acentos: ñandú, canción y árbol.\nSalto final\n",
      },
    ]);
  });

  it("rejects missing paths and files that are not directories with safe static errors", async () => {
    const dir = makeTempDir();
    const missingPath = path.join(dir, "missing-sensitive-name");
    await expectCorpusLoadError(() => loadCorpus(missingPath), "missing", [
      dir,
      "missing-sensitive-name",
    ]);

    const filePath = path.join(dir, "not-a-directory-sentinel.md");
    writeFileSync(filePath, "CONTENT_SENTINEL_NOT_DIR");
    await expectCorpusLoadError(() => loadCorpus(filePath), "not_directory", [
      dir,
      "not-a-directory-sentinel.md",
      "CONTENT_SENTINEL_NOT_DIR",
    ]);
  });

  it("rejects empty, unsupported-only, and only-blank directories", async () => {
    const emptyDir = path.join(makeTempDir(), "empty-dir-sentinel");
    mkdirSync(emptyDir);
    await expectCorpusLoadError(() => loadCorpus(emptyDir), "empty", [
      emptyDir,
      "empty-dir-sentinel",
    ]);

    const unsupportedDir = path.join(makeTempDir(), "unsupported-dir-sentinel");
    mkdirSync(unsupportedDir);
    writeFileSync(path.join(unsupportedDir, "notes.txt"), "CONTENT_SENTINEL_UNSUPPORTED");
    await expectCorpusLoadError(() => loadCorpus(unsupportedDir), "empty", [
      unsupportedDir,
      "unsupported-dir-sentinel",
      "notes.txt",
      "CONTENT_SENTINEL_UNSUPPORTED",
    ]);

    const blankDir = path.join(makeTempDir(), "blank-only-sentinel");
    mkdirSync(blankDir);
    writeFileSync(path.join(blankDir, "blank.md"), "\uFEFF \r\n\t ", "utf8");
    await expectCorpusLoadError(() => loadCorpus(blankDir), "empty", [
      blankDir,
      "blank-only-sentinel",
      "blank.md",
    ]);
  });

  it("rejects invalid UTF-8 without leaking content or paths", async () => {
    const dir = path.join(makeTempDir(), "invalid-utf8-sentinel");
    mkdirSync(dir);
    writeFileSync(
      path.join(dir, "broken.md"),
      Buffer.concat([Buffer.from("CONTENT_SENTINEL_INVALID"), Buffer.from([0xc3, 0x28])]),
    );

    await expectCorpusLoadError(() => loadCorpus(dir), "invalid_encoding", [
      dir,
      "invalid-utf8-sentinel",
      "broken.md",
      "CONTENT_SENTINEL_INVALID",
    ]);
  });

  it("rejects unreadable files and directories without leaking OS details", async () => {
    const dir = path.join(makeTempDir(), "unreadable-file-sentinel");
    mkdirSync(dir);
    const filePath = path.join(dir, "secret.md");
    writeFileSync(filePath, "CONTENT_SENTINEL_UNREADABLE");
    chmodSync(filePath, 0o000);
    try {
      await expectCorpusLoadError(() => loadCorpus(dir), "unreadable", [
        dir,
        "unreadable-file-sentinel",
        "secret.md",
        "CONTENT_SENTINEL_UNREADABLE",
      ]);
    } finally {
      chmodSync(filePath, 0o600);
    }

    const blockedDir = path.join(makeTempDir(), "unreadable-dir-sentinel");
    mkdirSync(blockedDir);
    writeFileSync(path.join(blockedDir, "inside.md"), "# Inside\nContenido.\n");
    chmodSync(blockedDir, 0o000);
    try {
      await expectCorpusLoadError(() => loadCorpus(blockedDir), "unreadable", [
        blockedDir,
        "unreadable-dir-sentinel",
        "inside.md",
      ]);
    } finally {
      chmodSync(blockedDir, 0o700);
    }
  });

  it("rejects invalid source values with a Safe CorpusLoadError", async () => {
    await expectCorpusLoadError(() => loadCorpus("   "), "invalid_source", []);
    await expectCorpusLoadError(() => loadCorpus("bad\0path"), "invalid_source", ["bad"]);
  });
});
