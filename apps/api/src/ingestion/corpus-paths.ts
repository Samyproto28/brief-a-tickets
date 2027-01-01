import path from "node:path";
import { fileURLToPath } from "node:url";

export interface RepoPaths {
  readonly apiPackageRoot: string;
  readonly repoRoot: string;
}

const DEFAULT_CORPUS_SOURCE = "corpus/music-saas";

export function resolveRepoPaths(moduleUrl: string | URL): RepoPaths {
  const moduleDir = path.dirname(fileURLToPath(moduleUrl));
  const apiPackageRoot = path.resolve(moduleDir, "..", "..");
  const repoRoot = path.resolve(apiPackageRoot, "..", "..");
  return { apiPackageRoot, repoRoot };
}

const REPO_ROOT = resolveRepoPaths(import.meta.url).repoRoot;

export function repoRootPath(): string {
  return REPO_ROOT;
}

export function resolveRepoPath(target: string): string {
  validatePathValue(target, "Invalid repository path");
  if (path.isAbsolute(target)) {
    return path.resolve(target);
  }
  return path.resolve(REPO_ROOT, target);
}

export function resolveCorpusSourceDir(source: string): string {
  validatePathValue(source, "Invalid corpus source");
  return resolveRepoPath(source);
}

export function defaultCorpusSourceDir(): string {
  return path.join(REPO_ROOT, DEFAULT_CORPUS_SOURCE);
}

function validatePathValue(value: string, message: string): void {
  if (typeof value !== "string" || value.trim().length === 0 || value.includes("\0")) {
    throw new RangeError(message);
  }
}
