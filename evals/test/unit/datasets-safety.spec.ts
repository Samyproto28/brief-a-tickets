import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { defaultCorpusSourceDir, repoRootPath } from "@brief-a-tickets/api/eval";
import { describe, expect, it } from "vitest";
import { briefsDirPath, fixturesDirPath, promptInjectionDirPath } from "../../src/config/paths.js";

interface ScannedFile {
  readonly path: string;
  readonly content: string;
}

interface PatternViolation {
  readonly file: string;
  readonly pattern: string;
}

const SYNTHETIC_DATA_DIRECTORIES = [
  briefsDirPath(),
  promptInjectionDirPath(),
  fixturesDirPath(),
  defaultCorpusSourceDir(),
] as const;

const CORPUS_DIRECTORIES = [
  defaultCorpusSourceDir(),
  path.join(fixturesDirPath(), "corpus"),
] as const;

const SECRET_AND_PII_PATTERNS = [
  { id: "openrouter_key_pattern", pattern: /sk-or-[a-z0-9_-]+/i },
  { id: "bearer_token_pattern", pattern: /\bbearer\s+[a-z0-9._~+/-]{8,}/i },
  { id: "postgres_url_with_credentials", pattern: /postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/]+@/i },
  { id: "email_pattern", pattern: /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i },
  { id: "http_url_pattern", pattern: /https?:\/\//i },
  {
    id: "credential_assignment_pattern",
    pattern: /\b(?:api[_-]?key|password|passwd|secret|token)\s*[:=]\s*["']?[^\s"',}]+/i,
  },
] as const;

async function collectFiles(directory: string): Promise<readonly ScannedFile[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: ScannedFile[] = [];

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(entryPath)));
    } else if (entry.isFile()) {
      files.push({
        path: path.relative(repoRootPath(), entryPath).split(path.sep).join("/"),
        content: await readFile(entryPath, "utf8"),
      });
    }
  }

  return files;
}

async function collectSyntheticDataFiles(): Promise<readonly ScannedFile[]> {
  const files: ScannedFile[] = [];
  for (const directory of SYNTHETIC_DATA_DIRECTORIES) {
    files.push(...(await collectFiles(directory)));
  }
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

describe("synthetic data safety", () => {
  it("contains no secret patterns, emails or URLs in briefs, labels, corpus and fixtures", async () => {
    const files = await collectSyntheticDataFiles();
    expect(files.length).toBeGreaterThan(0);

    const filePaths = files.map((file) => file.path);
    for (const expectedPath of [
      "evals/fixtures/llm-script.json",
      "evals/fixtures/golden/check-report.json",
      "evals/fixtures/golden/check-report.md",
    ]) {
      expect(filePaths).toContain(expectedPath);
    }
    const fixturesRoot = fixturesDirPath();
    const rootJsonFiles = (await readdir(fixturesRoot, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) =>
        path
          .relative(repoRootPath(), path.join(fixturesRoot, entry.name))
          .split(path.sep)
          .join("/"),
      )
      .sort();
    expect(rootJsonFiles).toContain("evals/fixtures/llm-script.json");
    for (const rootJsonFile of rootJsonFiles) {
      expect(filePaths).toContain(rootJsonFile);
    }

    const violations: PatternViolation[] = [];
    for (const file of files) {
      for (const { id, pattern } of SECRET_AND_PII_PATTERNS) {
        if (pattern.test(file.content)) {
          violations.push({ file: file.path, pattern: id });
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("marks every corpus document as synthetic and fixture content uses invented identifiers", async () => {
    for (const directory of CORPUS_DIRECTORIES) {
      const files = await collectFiles(directory);
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        expect(file.content).toMatch(/sintétic|fictici/i);
      }
    }

    const fixtureFiles = await collectFiles(path.join(fixturesDirPath(), "corpus"));
    const fixtureText = fixtureFiles.map((file) => file.content).join("\n");
    expect(fixtureText).toContain("art_fixture_001");
    expect(fixtureText).toContain("Sello Fixture");
  });
});
