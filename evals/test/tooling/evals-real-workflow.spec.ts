import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const WORKFLOW_PATH = path.join(REPO_ROOT, ".github", "workflows", "evals-real.yml");

type YamlScalar = string;
type YamlValue = YamlScalar | YamlMap | YamlValue[];

interface YamlMap {
  [key: string]: YamlValue;
}

const ENTRY_PATTERN = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/;

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function isIgnorable(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length === 0 || trimmed.startsWith("#");
}

function findNextContent(lines: readonly string[], from: number): number {
  let index = from;
  while (index < lines.length) {
    const line = lines[index];
    if (line !== undefined && !isIgnorable(line)) {
      return index;
    }
    index += 1;
  }
  return lines.length;
}

function stripScalarQuotes(value: string): string {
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

function parseScalar(raw: string): YamlValue {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner.length === 0) {
      return [];
    }
    return inner.split(",").map((item) => stripScalarQuotes(item));
  }
  return stripScalarQuotes(trimmed);
}

interface EntryText {
  readonly key: string;
  readonly rawValue: string | undefined;
}

function parseEntryText(text: string): EntryText | null {
  const match = ENTRY_PATTERN.exec(text.trim());
  if (match === null) {
    return null;
  }
  const key = match[1];
  if (key === undefined) {
    return null;
  }
  return { key, rawValue: match[2] };
}

function isBlockScalarIndicator(raw: string): boolean {
  return /^[|>][+-]?$/.test(raw.trim());
}

function parseBlockScalar(
  lines: readonly string[],
  start: number,
  parentIndent: number,
): { value: string; next: number } {
  let index = start;
  let contentIndent: number | null = null;
  const collected: string[] = [];
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) {
      break;
    }
    if (line.trim().length === 0) {
      collected.push("");
      index += 1;
      continue;
    }
    const indent = indentOf(line);
    if (indent <= parentIndent) {
      break;
    }
    if (contentIndent === null) {
      contentIndent = indent;
    }
    collected.push(indent >= contentIndent ? line.slice(contentIndent) : line.trimStart());
    index += 1;
  }
  return { value: `${collected.join("\n").replace(/\n+$/, "")}\n`, next: index };
}

function parseMappingEntry(
  lines: readonly string[],
  index: number,
  indent: number,
): { key: string; value: YamlValue; next: number } {
  const line = lines[index];
  if (line === undefined) {
    throw new Error(`Unexpected end of workflow at line ${index + 1}`);
  }
  const entry = parseEntryText(line.slice(indent));
  if (entry === null) {
    throw new Error(`Invalid mapping entry at line ${index + 1}`);
  }
  const rawValue = entry.rawValue;
  if (rawValue === undefined) {
    const nextIndex = findNextContent(lines, index + 1);
    const nextLine = lines[nextIndex];
    if (nextLine === undefined || indentOf(nextLine) <= indent) {
      return { key: entry.key, value: "", next: index + 1 };
    }
    const child = parseNode(lines, nextIndex, indentOf(nextLine));
    return { key: entry.key, value: child.value, next: child.next };
  }
  if (isBlockScalarIndicator(rawValue)) {
    const block = parseBlockScalar(lines, index + 1, indent);
    return { key: entry.key, value: block.value, next: block.next };
  }
  return { key: entry.key, value: parseScalar(rawValue), next: index + 1 };
}

function parseMapping(
  lines: readonly string[],
  start: number,
  indent: number,
): { value: YamlMap; next: number } {
  const map: YamlMap = {};
  let index = findNextContent(lines, start);
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) {
      break;
    }
    const lineIndent = indentOf(line);
    if (lineIndent < indent) {
      break;
    }
    if (lineIndent > indent) {
      throw new Error(`Unexpected indentation at line ${index + 1}`);
    }
    const trimmed = line.trim();
    if (trimmed.startsWith("- ") || trimmed === "-") {
      break;
    }
    const parsed = parseMappingEntry(lines, index, indent);
    map[parsed.key] = parsed.value;
    index = findNextContent(lines, parsed.next);
  }
  return { value: map, next: index };
}

function parseSequence(
  lines: readonly string[],
  start: number,
  indent: number,
): { value: YamlValue[]; next: number } {
  const items: YamlValue[] = [];
  let index = findNextContent(lines, start);
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) {
      break;
    }
    const lineIndent = indentOf(line);
    if (lineIndent < indent) {
      break;
    }
    if (lineIndent > indent) {
      throw new Error(`Unexpected indentation at line ${index + 1}`);
    }
    const trimmed = line.trim();
    if (!(trimmed.startsWith("- ") || trimmed === "-")) {
      break;
    }
    const afterDash = trimmed === "-" ? "" : trimmed.slice(2).trim();
    if (afterDash.length === 0) {
      const nextIndex = findNextContent(lines, index + 1);
      const nextLine = lines[nextIndex];
      if (nextLine === undefined || indentOf(nextLine) <= indent) {
        items.push("");
        index += 1;
        continue;
      }
      const child = parseNode(lines, nextIndex, indentOf(nextLine));
      items.push(child.value);
      index = findNextContent(lines, child.next);
      continue;
    }
    const entry = parseEntryText(afterDash);
    if (entry === null) {
      items.push(parseScalar(afterDash));
      index = findNextContent(lines, index + 1);
      continue;
    }
    const item: YamlMap = {};
    const rawValue = entry.rawValue;
    let nextIndex: number;
    if (rawValue === undefined) {
      const candidateIndex = findNextContent(lines, index + 1);
      const candidate = lines[candidateIndex];
      if (candidate === undefined || indentOf(candidate) <= indent) {
        item[entry.key] = "";
        nextIndex = index + 1;
      } else {
        const child = parseNode(lines, candidateIndex, indentOf(candidate));
        item[entry.key] = child.value;
        nextIndex = child.next;
      }
    } else if (isBlockScalarIndicator(rawValue)) {
      const block = parseBlockScalar(lines, index + 1, indent + 2);
      item[entry.key] = block.value;
      nextIndex = block.next;
    } else {
      item[entry.key] = parseScalar(rawValue);
      nextIndex = index + 1;
    }
    const continuationIndex = findNextContent(lines, nextIndex);
    const continuationLine = lines[continuationIndex];
    if (
      continuationLine !== undefined &&
      indentOf(continuationLine) > indent &&
      !continuationLine.trim().startsWith("- ")
    ) {
      const continuation = parseMapping(lines, continuationIndex, indentOf(continuationLine));
      for (const [key, value] of Object.entries(continuation.value)) {
        item[key] = value;
      }
      nextIndex = continuation.next;
    }
    items.push(item);
    index = findNextContent(lines, nextIndex);
  }
  return { value: items, next: index };
}

function parseNode(
  lines: readonly string[],
  start: number,
  indent: number,
): { value: YamlValue; next: number } {
  const index = findNextContent(lines, start);
  const line = lines[index];
  if (line === undefined) {
    return { value: "", next: lines.length };
  }
  const trimmed = line.trim();
  if (trimmed.startsWith("- ") || trimmed === "-") {
    return parseSequence(lines, index, indent);
  }
  return parseMapping(lines, index, indent);
}

function readWorkflowText(): string {
  return readFileSync(WORKFLOW_PATH, "utf8");
}

function parseWorkflow(): YamlMap {
  const lines = readWorkflowText().split(/\r?\n/);
  const parsed = parseNode(lines, 0, 0);
  return asMap(parsed.value, "workflow root");
}

function asMap(value: YamlValue | undefined, label: string): YamlMap {
  if (value === undefined || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be a mapping`);
  }
  return value;
}

function asString(value: YamlValue | undefined, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`${label} must be a scalar`);
  }
  return value;
}

function asArray(value: YamlValue | undefined, label: string): YamlValue[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be a sequence`);
  }
  return value;
}

function mapAt(map: YamlMap, key: string, label: string): YamlMap {
  return asMap(map[key], `${label}.${key}`);
}

function stringAt(map: YamlMap, key: string, label: string): string {
  return asString(map[key], `${label}.${key}`);
}

function arrayAt(map: YamlMap, key: string, label: string): YamlValue[] {
  return asArray(map[key], `${label}.${key}`);
}

function stepAt(steps: readonly YamlMap[], index: number): YamlMap {
  const step = steps[index];
  if (step === undefined) {
    throw new Error(`Missing workflow step ${index + 1}`);
  }
  return step;
}

const EXPECTED_INPUTS: Record<string, YamlMap> = {
  set: {
    description: "Set de evaluación (dev|holdout)",
    required: "false",
    default: "dev",
    type: "choice",
    options: ["dev", "holdout"],
  },
  model: {
    description: "ID fijado del modelo; vacío usa el default pinneado",
    required: "false",
    default: "",
    type: "string",
  },
  chunk_size: {
    description: "Tamaño de chunk; vacío usa el default vigente",
    required: "false",
    default: "",
    type: "string",
  },
  top_k: {
    description: "Top-k; vacío usa el default vigente",
    required: "false",
    default: "",
    type: "string",
  },
  max_budget_usd: {
    description: "Tope de gasto por corrida en USD",
    required: "false",
    default: "1.00",
    type: "string",
  },
};

describe("manual real evals workflow", () => {
  it("exists and parses as a structural mapping", () => {
    expect(existsSync(WORKFLOW_PATH)).toBe(true);
    const root = parseWorkflow();
    expect(stringAt(root, "name", "root")).toBe("Evals reales");
  });

  it("only accepts manual workflow_dispatch with exact inputs, permissions and concurrency", () => {
    const root = parseWorkflow();
    expect(Object.keys(root).sort()).toEqual([
      "concurrency",
      "env",
      "jobs",
      "name",
      "on",
      "permissions",
    ]);

    const triggers = mapAt(root, "on", "root");
    expect(Object.keys(triggers)).toEqual(["workflow_dispatch"]);
    for (const forbiddenTrigger of [
      "pull_request",
      "push",
      "schedule",
      "workflow_call",
      "workflow_run",
      "release",
      "repository_dispatch",
    ]) {
      expect(triggers[forbiddenTrigger]).toBeUndefined();
    }
    expect(readWorkflowText()).not.toMatch(
      /^\s*(?:pull_request|push|schedule|workflow_call|workflow_run):/m,
    );

    const dispatch = mapAt(triggers, "workflow_dispatch", "on");
    expect(Object.keys(dispatch)).toEqual(["inputs"]);
    const inputs = mapAt(dispatch, "inputs", "workflow_dispatch");
    expect(Object.keys(inputs).sort()).toEqual([
      "chunk_size",
      "max_budget_usd",
      "model",
      "set",
      "top_k",
    ]);
    for (const [name, expected] of Object.entries(EXPECTED_INPUTS)) {
      expect(inputs[name], `input ${name}`).toEqual(expected);
    }
    const setInput = mapAt(inputs, "set", "inputs");
    expect(arrayAt(setInput, "options", "inputs.set")).toEqual(["dev", "holdout"]);

    expect(mapAt(root, "permissions", "root")).toEqual({ contents: "read" });
    expect(mapAt(root, "concurrency", "root")).toEqual({
      group: "evals-real",
      "cancel-in-progress": "false",
    });
    expect(mapAt(root, "env", "root")).toEqual({
      NEXT_TELEMETRY_DISABLED: "1",
      ONNXRUNTIME_NODE_INSTALL_CUDA: "skip",
    });

    const jobs = mapAt(root, "jobs", "root");
    expect(Object.keys(jobs)).toEqual(["evals-real"]);
    const job = mapAt(jobs, "evals-real", "jobs");
    expect(Object.keys(job).sort()).toEqual(["environment", "runs-on", "steps", "timeout-minutes"]);
    expect(stringAt(job, "runs-on", "job")).toBe("ubuntu-latest");
    expect(stringAt(job, "environment", "job")).toBe("evals");
    expect(stringAt(job, "timeout-minutes", "job")).toBe("20");
  });

  it("references only the two eval secrets and price variables without product flags", () => {
    const workflowText = readWorkflowText();
    const secretRefs = [...workflowText.matchAll(/\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}/g)]
      .map((match) => match[1])
      .filter((name): name is string => name !== undefined);
    expect([...new Set(secretRefs)].sort()).toEqual([
      "EVAL_DATABASE_URL",
      "OPENROUTER_API_KEY_EVALS",
    ]);
    const secretTokens = workflowText.match(/\bsecrets\.[A-Za-z0-9_]+/g) ?? [];
    expect(secretTokens).toHaveLength((workflowText.match(/\bsecrets\b/g) ?? []).length);
    for (const token of secretTokens) {
      expect(["secrets.EVAL_DATABASE_URL", "secrets.OPENROUTER_API_KEY_EVALS"]).toContain(token);
    }

    const variableRefs = [...workflowText.matchAll(/\$\{\{\s*vars\.([A-Za-z0-9_]+)\s*\}\}/g)]
      .map((match) => match[1])
      .filter((name): name is string => name !== undefined);
    expect([...new Set(variableRefs)].sort()).toEqual([
      "EVAL_LLM_PRICE_INPUT_PER_MTOK",
      "EVAL_LLM_PRICE_OUTPUT_PER_MTOK",
    ]);
    const variableTokens = workflowText.match(/\bvars\.[A-Za-z0-9_]+/g) ?? [];
    expect(variableTokens).toHaveLength((workflowText.match(/\bvars\b/g) ?? []).length);
    for (const token of variableTokens) {
      expect([
        "vars.EVAL_LLM_PRICE_INPUT_PER_MTOK",
        "vars.EVAL_LLM_PRICE_OUTPUT_PER_MTOK",
      ]).toContain(token);
    }

    const inputExpressions = [
      ...workflowText.matchAll(/\$\{\{\s*inputs\.[A-Za-z0-9_]+\s*\}\}/g),
    ].map((match) => match[0]);
    expect(inputExpressions.sort()).toEqual([
      "${{ inputs.chunk_size }}",
      "${{ inputs.chunk_size }}",
      "${{ inputs.max_budget_usd }}",
      "${{ inputs.max_budget_usd }}",
      "${{ inputs.model }}",
      "${{ inputs.model }}",
      "${{ inputs.set }}",
      "${{ inputs.set }}",
      "${{ inputs.top_k }}",
      "${{ inputs.top_k }}",
    ]);

    for (const forbidden of [
      "GENERATION_ENABLED",
      "DEMO_KEY_ENABLED",
      "BYOK_ENABLED",
      "ADMIN_INGEST_ENABLED",
      "OPENROUTER_API_KEY_DEMO",
      "LLM_PROVIDER",
      "EMBEDDINGS_PROVIDER",
      "APP_ENV",
      "LLM_MODEL",
    ]) {
      expect(workflowText).not.toContain(forbidden);
    }
    expect(workflowText).not.toMatch(/\bLLM_PRICE_INPUT_PER_MTOK\b/);
    expect(workflowText).not.toMatch(/\bLLM_PRICE_OUTPUT_PER_MTOK\b/);
    expect(workflowText).not.toMatch(/holdout\.manifest|HOLDOUT_SECRET/i);
    expect((workflowText.match(/\.sealed/g) ?? []).length).toBe(2);
  });

  it("runs the ordered pipeline, deploys only the eval database and forwards inputs through env", () => {
    const root = parseWorkflow();
    const jobs = mapAt(root, "jobs", "root");
    const job = mapAt(jobs, "evals-real", "jobs");
    const steps = arrayAt(job, "steps", "job").map((step, index) =>
      asMap(step, `step ${index + 1}`),
    );
    expect(steps).toHaveLength(9);

    const checkout = stepAt(steps, 0);
    expect(checkout).toEqual({
      uses: "actions/checkout@v7",
      with: { "persist-credentials": "false" },
    });
    const setupNode = stepAt(steps, 1);
    expect(setupNode).toEqual({
      uses: "actions/setup-node@v7",
      with: { "node-version": "24", cache: "npm" },
    });

    expect(stepAt(steps, 2)).toEqual({ run: "npm ci" });
    expect(stepAt(steps, 3)).toEqual({ run: "npm run build" });

    const expectedArgsEnv = {
      SET_INPUT: "${{ inputs.set }}",
      MODEL_INPUT: "${{ inputs.model }}",
      CHUNK_SIZE_INPUT: "${{ inputs.chunk_size }}",
      TOP_K_INPUT: "${{ inputs.top_k }}",
      MAX_BUDGET_INPUT: "${{ inputs.max_budget_usd }}",
      EVAL_DATABASE_URL: "${{ secrets.EVAL_DATABASE_URL }}",
      OPENROUTER_API_KEY_EVALS: "${{ secrets.OPENROUTER_API_KEY_EVALS }}",
      EVAL_LLM_PRICE_INPUT_PER_MTOK: "${{ vars.EVAL_LLM_PRICE_INPUT_PER_MTOK }}",
      EVAL_LLM_PRICE_OUTPUT_PER_MTOK: "${{ vars.EVAL_LLM_PRICE_OUTPUT_PER_MTOK }}",
    };

    const preflightStep = stepAt(steps, 4);
    expect(preflightStep.name).toBe("Preflight real evals");
    expect(asMap(preflightStep.env, "preflight step env")).toEqual(expectedArgsEnv);

    const embeddingsStep = stepAt(steps, 5);
    expect(embeddingsStep).toEqual({ run: "npm run embeddings:fetch -w @brief-a-tickets/api" });

    const dbDeploy = stepAt(steps, 6);
    expect(dbDeploy).toEqual({
      run: "npm run db:deploy",
      env: {
        DATABASE_URL: "${{ secrets.EVAL_DATABASE_URL }}",
        DIRECT_URL: "${{ secrets.EVAL_DATABASE_URL }}",
      },
    });

    const evalStep = stepAt(steps, 7);
    expect(evalStep.name).toBe("Run real evals");
    expect(asMap(evalStep.env, "eval step env")).toEqual(expectedArgsEnv);

    for (const [index, step] of steps.entries()) {
      const run = step.run;
      if (typeof run === "string") {
        expect(run, `step ${index + 1} run script`).not.toContain("${{");
      }
      if (index !== 4 && index !== 6 && index !== 7) {
        expect(step.env, `step ${index + 1} env`).toBeUndefined();
      }
    }

    const preflightScript = stringAt(preflightStep, "run", "preflight step");
    const script = stringAt(evalStep, "run", "eval step");
    expect(preflightScript).toContain(
      'npm run preflight -w @brief-a-tickets/evals -- "${args[@]}"',
    );
    expect(script).toContain('npm run evals:real -- "${args[@]}"');
    expect(preflightScript).toBe(
      script.replace(
        'npm run evals:real -- "${args[@]}"',
        'npm run preflight -w @brief-a-tickets/evals -- "${args[@]}"',
      ),
    );
    for (const [label, candidate] of [
      ["preflight", preflightScript],
      ["eval", script],
    ] as const) {
      expect(candidate, `${label} args line`).toContain(
        'args=(--set "$SET_INPUT" --max-budget-usd "$MAX_BUDGET_INPUT")',
      );
      expect(candidate, `${label} model`).toMatch(
        /if \[ -n "\$MODEL_INPUT" \]; then\s+args\+=\(--model "\$MODEL_INPUT"\)\s+fi/,
      );
      expect(candidate, `${label} chunk`).toMatch(
        /if \[ -n "\$CHUNK_SIZE_INPUT" \]; then\s+args\+=\(--chunk-size "\$CHUNK_SIZE_INPUT"\)\s+fi/,
      );
      expect(candidate, `${label} top-k`).toMatch(
        /if \[ -n "\$TOP_K_INPUT" \]; then\s+args\+=\(--top-k "\$TOP_K_INPUT"\)\s+fi/,
      );
      expect(candidate, `${label} holdout`).toMatch(
        /if \[ "\$SET_INPUT" = "holdout" \]; then\s+args\+=\(--holdout \.sealed\/holdout\.json\)\s+fi/,
      );
      expect(candidate.indexOf("--set")).toBeLessThan(
        candidate.indexOf(label === "preflight" ? "npm run preflight" : "npm run evals:real"),
      );
      expect((candidate.match(/--model/g) ?? []).length).toBe(1);
      expect((candidate.match(/--chunk-size/g) ?? []).length).toBe(1);
      expect((candidate.match(/--top-k/g) ?? []).length).toBe(1);
      expect((candidate.match(/--holdout/g) ?? []).length).toBe(1);
      expect(candidate).not.toMatch(/\b(?:DATABASE_URL|DIRECT_URL)\b/);
    }

    const preflightIndex = steps.findIndex((step) => step.name === "Preflight real evals");
    const embeddingsIndex = steps.findIndex(
      (step) => step.run === "npm run embeddings:fetch -w @brief-a-tickets/api",
    );
    const dbDeployIndex = steps.findIndex((step) => step.run === "npm run db:deploy");
    const evalIndex = steps.findIndex((step) => step.name === "Run real evals");
    expect(preflightIndex).toBeGreaterThan(3);
    expect(preflightIndex).toBeLessThan(embeddingsIndex);
    expect(embeddingsIndex).toBeLessThan(dbDeployIndex);
    expect(dbDeployIndex).toBeLessThan(evalIndex);

    const upload = stepAt(steps, 8);
    expect(upload).toEqual({
      name: "Upload eval reports",
      if: "always()",
      uses: "actions/upload-artifact@v7",
      with: {
        name: "evals-real-report",
        path: "evals/reports/",
        "if-no-files-found": "ignore",
      },
    });
  });
});
