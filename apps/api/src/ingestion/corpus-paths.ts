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

export function resolveCorpusSourceDir(source: string): string {
  if (source.trim().length === 0 || source.includes("\0")) {
    throw new RangeError("Invalid corpus source");
  }
  if (path.isAbsolute(source)) {
    return path.resolve(source);
  }
  return path.resolve(REPO_ROOT, source);
}

export function defaultCorpusSourceDir(): string {
  return path.join(REPO_ROOT, DEFAULT_CORPUS_SOURCE);
}
