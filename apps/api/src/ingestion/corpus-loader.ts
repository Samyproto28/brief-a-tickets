import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { TextDecoder } from "node:util";
import { resolveRepoPaths } from "./corpus-paths.js";

export interface CorpusDocument {
  readonly source: string;
  readonly content: string;
}

export type CorpusLoadFailureReason =
  "missing" | "not_directory" | "empty" | "invalid_encoding" | "unreadable" | "invalid_source";

const CORPUS_LOAD_MESSAGES: Record<CorpusLoadFailureReason, string> = {
  missing: "Corpus source is missing",
  not_directory: "Corpus source is not a directory",
  empty: "Corpus contains no supported documents",
  invalid_encoding: "Corpus document is not valid UTF-8",
  unreadable: "Corpus source is unreadable",
  invalid_source: "Corpus source is invalid",
};

export class CorpusLoadError extends Error {
  readonly reason: CorpusLoadFailureReason;

  constructor(reason: CorpusLoadFailureReason) {
    super(CORPUS_LOAD_MESSAGES[reason]);
    this.name = "CorpusLoadError";
    this.reason = reason;
  }
}

const { repoRoot: REPO_ROOT } = resolveRepoPaths(import.meta.url);

export async function loadCorpus(sourceDir: string): Promise<readonly CorpusDocument[]> {
  if (typeof sourceDir !== "string" || sourceDir.trim().length === 0 || sourceDir.includes("\0")) {
    throw new CorpusLoadError("invalid_source");
  }

  const absoluteSourceDir = path.resolve(sourceDir);

  let sourceStats;
  try {
    sourceStats = await stat(absoluteSourceDir);
  } catch (error) {
    throw new CorpusLoadError(statFailureReason(error));
  }

  if (!sourceStats.isDirectory()) {
    throw new CorpusLoadError("not_directory");
  }

  let entries;
  try {
    entries = await readdir(absoluteSourceDir, { withFileTypes: true });
  } catch (error) {
    throw new CorpusLoadError(directoryFailureReason(error));
  }

  const fileNames = entries
    .filter((entry) => entry.isFile() && isSupportedFileName(entry.name))
    .map((entry) => entry.name)
    .sort(compareCodePoints);

  if (fileNames.length === 0) {
    throw new CorpusLoadError("empty");
  }

  const documents: CorpusDocument[] = [];
  for (const fileName of fileNames) {
    const filePath = path.join(absoluteSourceDir, fileName);
    const source = sourceForFile(filePath, absoluteSourceDir);

    let bytes: Buffer;
    try {
      bytes = await readFile(filePath);
    } catch {
      throw new CorpusLoadError("unreadable");
    }

    documents.push({ source, content: decodeDocument(bytes) });
  }

  if (documents.every((document) => document.content.trim().length === 0)) {
    throw new CorpusLoadError("empty");
  }

  return documents;
}

function isSupportedFileName(fileName: string): boolean {
  return fileName.endsWith(".md") || fileName.endsWith(".prisma");
}

function compareCodePoints(left: string, right: string): number {
  const leftCodePoints = Array.from(left, (character) => character.codePointAt(0) ?? 0);
  const rightCodePoints = Array.from(right, (character) => character.codePointAt(0) ?? 0);
  const length = Math.min(leftCodePoints.length, rightCodePoints.length);

  for (let index = 0; index < length; index += 1) {
    const leftCodePoint = leftCodePoints[index] ?? 0;
    const rightCodePoint = rightCodePoints[index] ?? 0;
    if (leftCodePoint !== rightCodePoint) {
      return leftCodePoint < rightCodePoint ? -1 : 1;
    }
  }

  if (leftCodePoints.length === rightCodePoints.length) {
    return 0;
  }
  return leftCodePoints.length < rightCodePoints.length ? -1 : 1;
}

function statFailureReason(error: unknown): CorpusLoadFailureReason {
  const code = fsErrorCode(error);
  if (code === "ENOENT") {
    return "missing";
  }
  if (code === "ENOTDIR") {
    return "not_directory";
  }
  return "unreadable";
}

function directoryFailureReason(error: unknown): CorpusLoadFailureReason {
  const code = fsErrorCode(error);
  if (code === "ENOENT") {
    return "missing";
  }
  if (code === "ENOTDIR") {
    return "not_directory";
  }
  return "unreadable";
}

function fsErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function sourceForFile(filePath: string, absoluteSourceDir: string): string {
  const repoRelative = path.relative(REPO_ROOT, filePath);
  const relative = isContainedRelative(repoRelative)
    ? repoRelative
    : path.relative(absoluteSourceDir, filePath);
  return normalizeDocumentSource(relative);
}

function isContainedRelative(relativePath: string): boolean {
  return (
    relativePath.length > 0 &&
    relativePath !== ".." &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  );
}

function normalizeDocumentSource(relativePath: string): string {
  const posixPath = relativePath.split(path.sep).join("/");
  const normalized = path.posix.normalize(posixPath);
  if (
    normalized.length === 0 ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.startsWith("/") ||
    normalized.includes("\\") ||
    normalized.includes("\0")
  ) {
    throw new CorpusLoadError("invalid_source");
  }
  return normalized;
}

function decodeDocument(bytes: Buffer): string {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let decoded: string;
  try {
    decoded = decoder.decode(bytes);
  } catch {
    throw new CorpusLoadError("invalid_encoding");
  }
  const withoutBom = decoded.startsWith("\uFEFF") ? decoded.slice(1) : decoded;
  return withoutBom.replace(/\r\n?/g, "\n");
}
