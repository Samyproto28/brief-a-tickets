import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { TextDecoder } from "node:util";
import { resolveRepoPath } from "@brief-a-tickets/api/eval";
import { briefsDirPath, promptInjectionDirPath } from "../config/paths.js";
import {
  labelledBriefSchema,
  promptInjectionBriefSchema,
  type LabelledBrief,
  type PromptInjectionAttack,
  type PromptInjectionBrief,
} from "./schemas.js";

export const PUBLIC_LABELLED_BRIEF_COUNT = 10;
export const PUBLIC_PROMPT_INJECTION_COUNT = 3;

export type DatasetValidationCode =
  | "invalid_directory"
  | "directory_missing"
  | "directory_not_directory"
  | "directory_unreadable"
  | "unreadable_file"
  | "invalid_encoding"
  | "invalid_json"
  | "invalid_schema"
  | "wrong_count"
  | "duplicate_id"
  | "duplicate_decision_id"
  | "duplicate_attack";

const DATASET_ERROR_MESSAGES: Record<DatasetValidationCode, string> = {
  invalid_directory: "Dataset directory is invalid",
  directory_missing: "Dataset directory is missing",
  directory_not_directory: "Dataset directory is not a directory",
  directory_unreadable: "Dataset directory is unreadable",
  unreadable_file: "Dataset file is unreadable",
  invalid_encoding: "Dataset file is not valid UTF-8",
  invalid_json: "Dataset file is not valid JSON",
  invalid_schema: "Dataset file does not match the expected schema",
  wrong_count: "Dataset file count does not match the expected count",
  duplicate_id: "Dataset contains duplicate brief identifiers",
  duplicate_decision_id: "Brief contains duplicate decision identifiers",
  duplicate_attack: "Prompt injection dataset contains duplicate attack types",
};

export class DatasetValidationError extends Error {
  readonly code: DatasetValidationCode;

  constructor(code: DatasetValidationCode) {
    super(DATASET_ERROR_MESSAGES[code]);
    this.name = "DatasetValidationError";
    this.code = code;
  }
}

export interface LoadDatasetOptions {
  readonly directory?: string;
  readonly expectedCount?: number;
}

export async function loadLabelledBriefs(
  options: LoadDatasetOptions = {},
): Promise<readonly LabelledBrief[]> {
  const briefs = await readDatasetItems(
    options.directory ?? briefsDirPath(),
    options.expectedCount ?? PUBLIC_LABELLED_BRIEF_COUNT,
    parseLabelledBrief,
  );

  const ids = new Set<string>();
  for (const brief of briefs) {
    if (ids.has(brief.id)) {
      throw new DatasetValidationError("duplicate_id");
    }
    ids.add(brief.id);

    const decisionIds = new Set<string>();
    for (const decision of brief.decisions) {
      if (decisionIds.has(decision.id)) {
        throw new DatasetValidationError("duplicate_decision_id");
      }
      decisionIds.add(decision.id);
    }
  }

  return [...briefs].sort((left, right) => compareCodePoints(left.id, right.id));
}

export async function loadPromptInjectionBriefs(
  options: LoadDatasetOptions = {},
): Promise<readonly PromptInjectionBrief[]> {
  const briefs = await readDatasetItems(
    options.directory ?? promptInjectionDirPath(),
    options.expectedCount ?? PUBLIC_PROMPT_INJECTION_COUNT,
    parsePromptInjectionBrief,
  );

  const ids = new Set<string>();
  const attacks = new Set<PromptInjectionAttack>();
  for (const brief of briefs) {
    if (ids.has(brief.id)) {
      throw new DatasetValidationError("duplicate_id");
    }
    ids.add(brief.id);

    if (attacks.has(brief.attack)) {
      throw new DatasetValidationError("duplicate_attack");
    }
    attacks.add(brief.attack);
  }

  return [...briefs].sort((left, right) => compareCodePoints(left.id, right.id));
}

async function readDatasetItems<T>(
  directory: string,
  expectedCount: number,
  parse: (value: unknown) => T | null,
): Promise<readonly T[]> {
  const absoluteDirectory = resolveDatasetDirectory(directory);

  let directoryStats;
  try {
    directoryStats = await stat(absoluteDirectory);
  } catch (error) {
    throw new DatasetValidationError(statFailureCode(error));
  }
  if (!directoryStats.isDirectory()) {
    throw new DatasetValidationError("directory_not_directory");
  }

  let entries;
  try {
    entries = await readdir(absoluteDirectory, { withFileTypes: true });
  } catch (error) {
    throw new DatasetValidationError(directoryFailureCode(error));
  }

  const fileNames = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort(compareCodePoints);

  if (fileNames.length !== expectedCount) {
    throw new DatasetValidationError("wrong_count");
  }

  const items: T[] = [];
  for (const fileName of fileNames) {
    const filePath = path.join(absoluteDirectory, fileName);

    let bytes: Buffer;
    try {
      bytes = await readFile(filePath);
    } catch {
      throw new DatasetValidationError("unreadable_file");
    }

    const item = parseJson(decodeUtf8(bytes), parse);
    if (item === null) {
      throw new DatasetValidationError("invalid_schema");
    }
    items.push(item);
  }

  return items;
}

function resolveDatasetDirectory(directory: string): string {
  try {
    return resolveRepoPath(directory);
  } catch {
    throw new DatasetValidationError("invalid_directory");
  }
}

function decodeUtf8(bytes: Buffer): string {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let decoded: string;
  try {
    decoded = decoder.decode(bytes);
  } catch {
    throw new DatasetValidationError("invalid_encoding");
  }
  return decoded.startsWith("\uFEFF") ? decoded.slice(1) : decoded;
}

function parseJson<T>(text: string, parse: (value: unknown) => T | null): T | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DatasetValidationError("invalid_json");
  }
  return parse(value);
}

function parseLabelledBrief(value: unknown): LabelledBrief | null {
  const result = labelledBriefSchema.safeParse(value);
  return result.success ? result.data : null;
}

function parsePromptInjectionBrief(value: unknown): PromptInjectionBrief | null {
  const result = promptInjectionBriefSchema.safeParse(value);
  return result.success ? result.data : null;
}

function statFailureCode(error: unknown): DatasetValidationCode {
  const code = fsErrorCode(error);
  if (code === "ENOENT") {
    return "directory_missing";
  }
  if (code === "ENOTDIR") {
    return "directory_not_directory";
  }
  return "directory_unreadable";
}

function directoryFailureCode(error: unknown): DatasetValidationCode {
  const code = fsErrorCode(error);
  if (code === "ENOENT") {
    return "directory_missing";
  }
  if (code === "ENOTDIR") {
    return "directory_not_directory";
  }
  return "directory_unreadable";
}

function fsErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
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
