import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const CI_WORKFLOW_PATH = path.join(REPO_ROOT, ".github", "workflows", "ci.yml");

const EXPECTED_CHECKS_RUNS = [
  "npm ci",
  "npm run typecheck",
  "npm run lint",
  "npm run boundaries",
  "npm run deadcode",
  "npm test",
  "npm run build",
  "npm run evals:check",
] as const;

const FORBIDDEN_TIMING_ASSERTION_PATTERNS = [
  /\bdate\s+\+%s\b/,
  /\bSECONDS\b/,
  /\bperformance\.now\b/,
  /\belapsed\b/i,
  /\bduration\b/i,
  /<\s*30(?:\.0+)?\s*s?\b/,
  /\b30000\b/,
  /(^|\s)time\s+(npm|node|npx|bash|sh)\b/,
] as const;

function readCiWorkflowLines(): string[] {
  return readFileSync(CI_WORKFLOW_PATH, "utf8").split(/\r?\n/);
}

function lineIndent(line: string): number {
  return line.length - line.trimStart().length;
}

function isIgnorable(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length === 0 || trimmed.startsWith("#");
}

function topLevelSection(lines: readonly string[], key: string): string[] {
  const start = lines.findIndex((line) => lineIndent(line) === 0 && line.trim() === `${key}:`);
  if (start === -1) {
    throw new Error(`Missing top-level ${key} section`);
  }
  const section: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) {
      continue;
    }
    if (!isIgnorable(line) && lineIndent(line) === 0) {
      break;
    }
    section.push(line);
  }
  return section;
}

function parseJobs(lines: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const section = topLevelSection(lines, "jobs");
  const jobs = new Map<string, string[]>();
  let current: string | null = null;
  for (const line of section) {
    if (isIgnorable(line)) {
      if (current !== null) {
        jobs.get(current)?.push(line);
      }
      continue;
    }
    if (lineIndent(line) === 2) {
      const match = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
      if (match?.[1] !== undefined) {
        current = match[1];
        jobs.set(current, []);
        continue;
      }
    }
    if (current !== null) {
      jobs.get(current)?.push(line);
    }
  }
  return jobs;
}

function parseTriggers(lines: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const section = topLevelSection(lines, "on");
  const triggers = new Map<string, string[]>();
  let current: string | null = null;
  for (const line of section) {
    if (isIgnorable(line)) {
      continue;
    }
    if (lineIndent(line) === 2) {
      const match = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
      if (match?.[1] !== undefined) {
        current = match[1];
        triggers.set(current, []);
        continue;
      }
    }
    if (current !== null) {
      triggers.get(current)?.push(line);
    }
  }
  return triggers;
}

function extractRunCommands(blockLines: readonly string[]): string[] {
  const commands: string[] = [];
  for (const line of blockLines) {
    if (isIgnorable(line)) {
      continue;
    }
    const match = /^\s*-\s+run:\s*(.+?)\s*$/.exec(line);
    if (match?.[1] !== undefined) {
      commands.push(stripQuotes(match[1]));
    }
  }
  return commands;
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

describe("CI checks workflow", () => {
  const lines = readCiWorkflowLines();
  const jobs = parseJobs(lines);
  const triggers = parseTriggers(lines);

  it("keeps the required jobs list and triggers unchanged", () => {
    expect([...jobs.keys()].sort()).toEqual([
      "checks",
      "db-tests",
      "dependency-review",
      "secret-scan",
    ]);
    expect([...triggers.keys()].sort()).toEqual(["pull_request", "push"]);

    const pushLines = triggers.get("push") ?? [];
    const branches: string[] = [];
    let inBranches = false;
    for (const line of pushLines) {
      if (isIgnorable(line)) {
        continue;
      }
      const indent = lineIndent(line);
      if (indent === 4 && /^    branches:\s*$/.test(line)) {
        inBranches = true;
        continue;
      }
      if (inBranches && indent === 6) {
        const match = /^      -\s+(.+?)\s*$/.exec(line);
        if (match?.[1] !== undefined) {
          branches.push(stripQuotes(match[1]));
        }
        continue;
      }
      if (indent <= 4) {
        inBranches = false;
      }
    }
    expect(branches.sort()).toEqual(["main", "staging"]);
  });

  it("runs evals:check in the checks job after build while keeping every required check", () => {
    const checksLines = jobs.get("checks");
    expect(checksLines).toBeDefined();
    const runs = extractRunCommands(checksLines ?? []);

    expect(runs).toEqual([...EXPECTED_CHECKS_RUNS]);
    expect(runs.indexOf("npm run evals:check")).toBeGreaterThan(runs.indexOf("npm run build"));
    for (const required of EXPECTED_CHECKS_RUNS) {
      expect(runs).toContain(required);
    }
  });

  it("injects no secrets or product flags into the checks job", () => {
    const checksText = (jobs.get("checks") ?? []).join("\n");
    expect(checksText).not.toMatch(/\bsecrets\./);
    expect(checksText).not.toMatch(/\$\{\{\s*secrets\b/);
    expect(checksText).not.toMatch(/^\s+env:/m);
    for (const forbidden of [
      "OPENROUTER_API_KEY",
      "EVAL_DATABASE_URL",
      "DATABASE_URL",
      "GENERATION_ENABLED",
      "DEMO_KEY_ENABLED",
      "BYOK_ENABLED",
      "ADMIN_INGEST_ENABLED",
    ]) {
      expect(checksText).not.toContain(forbidden);
    }
  });

  it("contains no duration assertion or timing check", () => {
    const workflowText = readFileSync(CI_WORKFLOW_PATH, "utf8");
    for (const pattern of FORBIDDEN_TIMING_ASSERTION_PATTERNS) {
      expect(workflowText).not.toMatch(pattern);
    }
  });
});
