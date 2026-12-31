import { createHash, randomBytes } from "node:crypto";
import { open, readFile, rename, unlink, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { TextDecoder } from "node:util";
import { resolveRepoPath } from "@brief-a-tickets/api/eval";
import { holdoutManifestPath } from "../config/paths.js";
import {
  holdoutDocumentSchema,
  holdoutManifestSchema,
  type HoldoutManifest,
  type LabelledBrief,
} from "./schemas.js";

export const HOLDOUT_BRIEF_COUNT = 3;

export type HoldoutValidationCode =
  | "invalid_path"
  | "holdout_missing"
  | "holdout_not_file"
  | "holdout_unreadable"
  | "holdout_invalid_encoding"
  | "holdout_invalid_json"
  | "holdout_wrong_count"
  | "holdout_invalid_schema"
  | "holdout_duplicate_brief_id"
  | "holdout_duplicate_decision_id"
  | "manifest_missing"
  | "manifest_not_file"
  | "manifest_unreadable"
  | "manifest_invalid_encoding"
  | "manifest_invalid_json"
  | "manifest_wrong_count"
  | "manifest_invalid_schema"
  | "manifest_hash_mismatch"
  | "manifest_write_failed";

const HOLDOUT_ERROR_MESSAGES: Record<HoldoutValidationCode, string> = {
  invalid_path: "Holdout path is invalid",
  holdout_missing: "Holdout file is missing",
  holdout_not_file: "Holdout path is not a file",
  holdout_unreadable: "Holdout file is unreadable",
  holdout_invalid_encoding: "Holdout file is not valid UTF-8",
  holdout_invalid_json: "Holdout file is not valid JSON",
  holdout_wrong_count: "Holdout document must contain exactly 3 briefs",
  holdout_invalid_schema: "Holdout document does not match the expected schema",
  holdout_duplicate_brief_id: "Holdout document contains duplicate brief identifiers",
  holdout_duplicate_decision_id: "Holdout brief contains duplicate decision identifiers",
  manifest_missing: "Holdout manifest is missing",
  manifest_not_file: "Holdout manifest path is not a file",
  manifest_unreadable: "Holdout manifest is unreadable",
  manifest_invalid_encoding: "Holdout manifest is not valid UTF-8",
  manifest_invalid_json: "Holdout manifest is not valid JSON",
  manifest_wrong_count: "Holdout manifest count must be 3",
  manifest_invalid_schema: "Holdout manifest does not match the expected schema",
  manifest_hash_mismatch: "Holdout file hash does not match the manifest",
  manifest_write_failed: "Holdout manifest could not be written",
};

export class HoldoutValidationError extends Error {
  readonly code: HoldoutValidationCode;

  constructor(code: HoldoutValidationCode) {
    super(HOLDOUT_ERROR_MESSAGES[code]);
    this.name = "HoldoutValidationError";
    this.code = code;
  }
}

export interface VerifyHoldoutFilesOptions {
  readonly holdoutPath: string;
  readonly manifestPath?: string;
}

export interface WriteHoldoutManifestOptions {
  readonly holdoutPath: string;
  readonly manifestPath?: string;
}

type DocumentKind = "holdout" | "manifest";

export async function verifyHoldoutFiles(
  options: VerifyHoldoutFilesOptions,
): Promise<readonly LabelledBrief[]> {
  const holdoutPath = resolveInputPath(options.holdoutPath);
  const manifestPath = resolveInputPath(options.manifestPath ?? holdoutManifestPath());

  const holdoutBytes = await readDocumentBytes(holdoutPath, "holdout");
  const manifestBytes = await readDocumentBytes(manifestPath, "manifest");
  const manifest = parseManifestDocument(manifestBytes);
  if (sha256Hex(holdoutBytes) !== manifest.sha256) {
    throw new HoldoutValidationError("manifest_hash_mismatch");
  }

  return parseHoldoutBriefs(holdoutBytes);
}

export async function writeHoldoutManifest(
  options: WriteHoldoutManifestOptions,
): Promise<HoldoutManifest> {
  const holdoutPath = resolveInputPath(options.holdoutPath);
  const manifestPath = resolveInputPath(options.manifestPath ?? holdoutManifestPath());

  const holdoutBytes = await readDocumentBytes(holdoutPath, "holdout");
  parseHoldoutBriefs(holdoutBytes);

  const manifest: HoldoutManifest = {
    count: HOLDOUT_BRIEF_COUNT,
    sha256: sha256Hex(holdoutBytes),
  };
  await writeManifestAtomic(manifestPath, manifest);
  return manifest;
}

function resolveInputPath(value: string): string {
  try {
    return resolveRepoPath(value);
  } catch {
    throw new HoldoutValidationError("invalid_path");
  }
}

async function readDocumentBytes(targetPath: string, kind: DocumentKind): Promise<Buffer> {
  try {
    return await readFile(targetPath);
  } catch (error) {
    const code = fsErrorCode(error);
    if (code === "ENOENT") {
      throw new HoldoutValidationError(kind === "holdout" ? "holdout_missing" : "manifest_missing");
    }
    if (code === "EISDIR" || code === "ENOTDIR") {
      throw new HoldoutValidationError(
        kind === "holdout" ? "holdout_not_file" : "manifest_not_file",
      );
    }
    throw new HoldoutValidationError(
      kind === "holdout" ? "holdout_unreadable" : "manifest_unreadable",
    );
  }
}

function parseManifestDocument(bytes: Buffer): HoldoutManifest {
  const value = parseJsonDocument(bytes, "manifest");
  if (isRecord(value) && typeof value.count === "number" && value.count !== 3) {
    throw new HoldoutValidationError("manifest_wrong_count");
  }
  const parsed = holdoutManifestSchema.safeParse(value);
  if (!parsed.success) {
    throw new HoldoutValidationError("manifest_invalid_schema");
  }
  return parsed.data;
}

function parseHoldoutBriefs(bytes: Buffer): readonly LabelledBrief[] {
  const value = parseJsonDocument(bytes, "holdout");
  if (isRecord(value) && Array.isArray(value.briefs) && value.briefs.length !== 3) {
    throw new HoldoutValidationError("holdout_wrong_count");
  }
  const parsed = holdoutDocumentSchema.safeParse(value);
  if (!parsed.success) {
    throw new HoldoutValidationError("holdout_invalid_schema");
  }

  const briefIds = new Set<string>();
  for (const brief of parsed.data.briefs) {
    if (briefIds.has(brief.id)) {
      throw new HoldoutValidationError("holdout_duplicate_brief_id");
    }
    briefIds.add(brief.id);

    const decisionIds = new Set<string>();
    for (const decision of brief.decisions) {
      if (decisionIds.has(decision.id)) {
        throw new HoldoutValidationError("holdout_duplicate_decision_id");
      }
      decisionIds.add(decision.id);
    }
  }

  return parsed.data.briefs;
}

function parseJsonDocument(bytes: Buffer, kind: DocumentKind): unknown {
  const text = decodeDocumentText(bytes, kind);
  try {
    return JSON.parse(text);
  } catch {
    throw new HoldoutValidationError(
      kind === "holdout" ? "holdout_invalid_json" : "manifest_invalid_json",
    );
  }
}

function decodeDocumentText(bytes: Buffer, kind: DocumentKind): string {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let decoded: string;
  try {
    decoded = decoder.decode(bytes);
  } catch {
    throw new HoldoutValidationError(
      kind === "holdout" ? "holdout_invalid_encoding" : "manifest_invalid_encoding",
    );
  }
  return decoded.startsWith("\uFEFF") ? decoded.slice(1) : decoded;
}

async function writeManifestAtomic(targetPath: string, manifest: HoldoutManifest): Promise<void> {
  const directory = path.dirname(targetPath);
  const tempPath = path.join(
    directory,
    `.${path.basename(targetPath)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );
  const serialized = `${JSON.stringify({ count: manifest.count, sha256: manifest.sha256 }, null, 2)}\n`;

  let handle: FileHandle | undefined;
  try {
    handle = await open(tempPath, "wx");
    await handle.writeFile(serialized, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(tempPath, targetPath);
  } catch {
    if (handle !== undefined) {
      await handle.close().catch(() => undefined);
    }
    await unlink(tempPath).catch(() => undefined);
    throw new HoldoutValidationError("manifest_write_failed");
  }
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fsErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}
