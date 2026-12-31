import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { repoRootPath } from "@brief-a-tickets/api/eval";
import { afterEach, describe, expect, it } from "vitest";
import {
  briefsDirPath,
  evalsRootPath,
  fixturesDirPath,
  holdoutManifestPath,
  promptInjectionDirPath,
  reportsDirPath,
} from "../../src/config/paths.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "brief-a-tickets-evals-paths-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("evals repo-anchored paths", () => {
  it("resolves datasets, fixtures, reports, and manifest under the repo evals directory", () => {
    expect(repoRootPath()).toBe(REPO_ROOT);
    expect(evalsRootPath()).toBe(path.join(REPO_ROOT, "evals"));
    expect(briefsDirPath()).toBe(path.join(REPO_ROOT, "evals", "briefs"));
    expect(promptInjectionDirPath()).toBe(path.join(REPO_ROOT, "evals", "prompt-injection"));
    expect(fixturesDirPath()).toBe(path.join(REPO_ROOT, "evals", "fixtures"));
    expect(reportsDirPath()).toBe(path.join(REPO_ROOT, "evals", "reports"));
    expect(holdoutManifestPath()).toBe(path.join(REPO_ROOT, "evals", "holdout.manifest.json"));
  });

  it("stays anchored to the repo root regardless of the process working directory", () => {
    const originalCwd = process.cwd();
    const otherDir = makeTempDir();
    try {
      process.chdir(otherDir);
      expect(evalsRootPath()).toBe(path.join(REPO_ROOT, "evals"));
      expect(briefsDirPath()).toBe(path.join(REPO_ROOT, "evals", "briefs"));
      expect(promptInjectionDirPath()).toBe(path.join(REPO_ROOT, "evals", "prompt-injection"));
      expect(fixturesDirPath()).toBe(path.join(REPO_ROOT, "evals", "fixtures"));
      expect(reportsDirPath()).toBe(path.join(REPO_ROOT, "evals", "reports"));
      expect(holdoutManifestPath()).toBe(path.join(REPO_ROOT, "evals", "holdout.manifest.json"));
    } finally {
      process.chdir(originalCwd);
    }
  });
});
