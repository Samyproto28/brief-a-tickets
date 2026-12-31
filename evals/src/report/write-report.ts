import { randomBytes } from "node:crypto";
import { link, mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { reportsDirPath } from "../config/paths.js";
import type { Clock } from "../runner/clock.js";
import type { EvalSet } from "./types.js";

const MAX_COLLISION_ATTEMPTS = 10_000;

const REPORT_WRITE_MESSAGES = {
  invalid_set: "Report set is invalid",
  invalid_timestamp: "Report timestamp is invalid",
  report_write_failed: "Report could not be written",
} as const;

export class ReportWriteError extends Error {
  readonly code: keyof typeof REPORT_WRITE_MESSAGES;

  constructor(code: keyof typeof REPORT_WRITE_MESSAGES) {
    super(REPORT_WRITE_MESSAGES[code]);
    this.name = "ReportWriteError";
    this.code = code;
  }
}

export interface WriteReportInput {
  readonly set: EvalSet;
  readonly clock: Clock;
  readonly json: string;
  readonly markdown: string;
  readonly reportsDir?: string;
}

export interface WrittenReportPaths {
  readonly json: string;
  readonly markdown: string;
}

export async function writeReport(input: WriteReportInput): Promise<WrittenReportPaths> {
  if (input.set !== "dev" && input.set !== "holdout") {
    throw new ReportWriteError("invalid_set");
  }
  const timestamp = formatReportTimestamp(input.clock);
  const directory = path.resolve(input.reportsDir ?? reportsDirPath());

  let tempJson: string | undefined;
  let tempMarkdown: string | undefined;
  try {
    await mkdir(directory, { recursive: true });
    tempJson = await writeTempFile(directory, "json", input.json);
    tempMarkdown = await writeTempFile(directory, "md", input.markdown);

    for (let attempt = 1; attempt <= MAX_COLLISION_ATTEMPTS; attempt += 1) {
      const suffix = attempt === 1 ? "" : `-${attempt}`;
      const baseName = `${input.set}-${timestamp}${suffix}`;
      const jsonPath = path.join(directory, `${baseName}.json`);
      const markdownPath = path.join(directory, `${baseName}.md`);

      let jsonLinked = false;
      try {
        await link(tempJson, jsonPath);
        jsonLinked = true;
        await link(tempMarkdown, markdownPath);
      } catch (error) {
        if (jsonLinked) {
          await unlink(jsonPath).catch(() => undefined);
        }
        if (isErrnoCode(error, "EEXIST")) {
          continue;
        }
        throw error;
      }

      await Promise.all([
        unlink(tempJson).catch(() => undefined),
        unlink(tempMarkdown).catch(() => undefined),
      ]);
      return { json: jsonPath, markdown: markdownPath };
    }
    throw new ReportWriteError("report_write_failed");
  } catch (error) {
    if (tempJson !== undefined) {
      await unlink(tempJson).catch(() => undefined);
    }
    if (tempMarkdown !== undefined) {
      await unlink(tempMarkdown).catch(() => undefined);
    }
    if (error instanceof ReportWriteError) {
      throw error;
    }
    throw new ReportWriteError("report_write_failed");
  }
}

function formatReportTimestamp(clock: Clock): string {
  let date: Date;
  try {
    date = clock.now();
  } catch {
    throw new ReportWriteError("invalid_timestamp");
  }
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new ReportWriteError("invalid_timestamp");
  }
  return date.toISOString().slice(0, 19).replace(/[-:]/g, "") + "Z";
}

async function writeTempFile(directory: string, label: string, content: string): Promise<string> {
  const tempPath = path.join(
    directory,
    `.report.${label}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
  );
  let handle: FileHandle | undefined;
  try {
    handle = await open(tempPath, "wx");
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    return tempPath;
  } catch (error) {
    if (handle !== undefined) {
      await handle.close().catch(() => undefined);
    }
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

function isErrnoCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}
