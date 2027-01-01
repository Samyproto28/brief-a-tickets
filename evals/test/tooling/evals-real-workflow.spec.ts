import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const WORKFLOW_PATH = path.join(REPO_ROOT, ".github", "workflows", "evals-real.yml");

interface MappingEntry {
  readonly key: string;
  readonly value: string;
  readonly block: readonly string[];
}

interface ParsedStep {
  readonly name?: string;
  readonly uses?: string;
  readonly if?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, string>>;
  readonly env?: Readonly<Record<string, string>>;
}

const KEY_PATTERN = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+)):(?:\s+(.*))?$/;

function readWorkflow(): { text: string; lines: readonly string[] } {
  const text = readFileSync(WORKFLOW_PATH, "utf8");
  return { text, lines: text.split(/\r?\n/) };
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function isIgnorable(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length === 0 || trimmed.startsWith("#");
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

function parseMappingEntries(lines: readonly string[], indent: number): readonly MappingEntry[] {
  const entries: { key: string; value: string; block: string[] }[] = [];
  let current: { key: string; value: string; block: string[] } | null = null;
  for (const line of lines) {
    if (isIgnorable(line)) {
      continue;
    }
    const lineIndent = indentOf(line);
    if (lineIndent < indent) {
      throw new Error(`Unexpected indentation: ${line}`);
    }
    if (lineIndent === indent) {
      const match = KEY_PATTERN.exec(line.slice(lineIndent));
      const key = match?.[1] ?? match?.[2] ?? match?.[3];
      if (match === null || key === undefined) {
        throw new Error(`Expected mapping entry: ${line}`);
      }
      if (entries.some((entry) => entry.key === key)) {
        throw new Error(`Duplicate mapping key: ${key}`);
      }
      current = { key, value: match[4] ?? "", block: [] };
      entries.push(current);
      continue;
    }
    if (current === null) {
      throw new Error(`Unexpected nested line: ${line}`);
    }
    current.block.push(line);
  }
  return entries;
}

function parseScalarMap(
  lines: readonly string[],
  indent: number,
  label: string,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of parseMappingEntries(lines, indent)) {
    if (entry.block.length > 0) {
      throw new Error(`${label}.${entry.key} must be a scalar`);
    }
    result[entry.key] = stripQuotes(entry.value);
  }
  return result;
}

function parseInlineList(value: string): readonly string[] {
  if (!value.startsWith("[") || !value.endsWith("]")) {
    throw new Error(`Expected inline list: ${value}`);
  }
  const inner = value.slice(1, -1).trim();
  if (inner.length === 0) {
    return [];
  }
  return inner.split(",").map((item) => stripQuotes(item));
}

function parseTopLevel(lines: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const sections = new Map<string, string[]>();
  let current: string | null = null;
  for (const line of lines) {
    if (!isIgnorable(line) && indentOf(line) === 0) {
      const match = KEY_PATTERN.exec(line);
      const key = match?.[1] ?? match?.[2] ?? match?.[3];
      if (match === null || key === undefined) {
        throw new Error(`Invalid top-level line: ${line}`);
      }
      if (sections.has(key)) {
        throw new Error(`Duplicate top-level key: ${key}`);
      }
      current = key;
      sections.set(key, []);
      continue;
    }
    if (current !== null) {
      sections.get(current)?.push(line);
    }
  }
  return sections;
}

function blockScalar(block: readonly string[]): string {
  const minIndent = Math.min(...block.map(indentOf));
  return `${block.map((line) => line.slice(minIndent)).join("\n")}\n`;
}

function parseStep(stepLines: readonly string[]): ParsedStep {
  const fields = parseMappingEntries(stepLines, 8);
  const step: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.key === "env" || field.key === "with") {
      step[field.key] = parseScalarMap(field.block, 10, `step.${field.key}`);
    } else if (field.key === "run" && field.value.trim() === "|") {
      step.run = blockScalar(field.block);
    } else if (field.block.length > 0) {
      throw new Error(`Unexpected nested step field: ${field.key}`);
    } else {
      step[field.key] = stripQuotes(field.value);
    }
  }
  return step as ParsedStep;
}

function parseSteps(stepLines: readonly string[]): readonly ParsedStep[] {
  const steps: string[][] = [];
  let current: string[] | null = null;
  for (const line of stepLines) {
    if (isIgnorable(line)) {
      continue;
    }
    if (indentOf(line) === 6 && line.trimStart().startsWith("- ")) {
      current = [`        ${line.trimStart().slice(2)}`];
      steps.push(current);
      continue;
    }
    if (current === null) {
      throw new Error(`Unexpected step line: ${line}`);
    }
    current.push(line);
  }
  return steps.map(parseStep);
}

function readStep(steps: readonly ParsedStep[], index: number): ParsedStep {
  const step = steps[index];
  if (step === undefined) {
    throw new Error(`Missing workflow step ${index + 1}`);
  }
  return step;
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`${label} must be a string`);
  }
  return value;
}

const EXPECTED_INPUTS: Record<string, Readonly<Record<string, string | readonly string[]>>> = {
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

const EXPECTED_ARGS_ENV = {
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

describe("manual real evals workflow", () => {
  it("exists with the expected manual trigger, exact inputs, permissions, concurrency, env and job", () => {
    expect(existsSync(WORKFLOW_PATH)).toBe(true);
    const { text, lines } = readWorkflow();
    const root = parseTopLevel(lines);
    expect([...root.keys()].sort()).toEqual([
      "concurrency",
      "env",
      "jobs",
      "name",
      "on",
      "permissions",
    ]);
    expect(lines.find((line) => line.startsWith("name:"))).toBe("name: Evals reales");

    const onLines = root.get("on") ?? [];
    const triggers = parseMappingEntries(onLines, 2);
    expect(triggers.map((entry) => entry.key)).toEqual(["workflow_dispatch"]);
    expect(text).not.toMatch(
      /^\s*(?:pull_request|push|schedule|workflow_call|workflow_run|release|repository_dispatch):/m,
    );
    const dispatch = triggers[0];
    const dispatchFields = parseMappingEntries(dispatch?.block ?? [], 4);
    expect(dispatchFields.map((entry) => entry.key)).toEqual(["inputs"]);
    const inputEntries = parseMappingEntries(dispatchFields[0]?.block ?? [], 6);
    expect(inputEntries.map((entry) => entry.key).sort()).toEqual(
      Object.keys(EXPECTED_INPUTS).sort(),
    );

    const parsedInputs: Record<string, Record<string, string | readonly string[]>> = {};
    for (const inputEntry of inputEntries) {
      const input: Record<string, string | readonly string[]> = {};
      for (const field of parseMappingEntries(inputEntry.block, 8)) {
        if (field.block.length > 0) {
          throw new Error(`Unexpected nested input field: ${field.key}`);
        }
        input[field.key] =
          field.key === "options" ? parseInlineList(field.value) : stripQuotes(field.value);
      }
      parsedInputs[inputEntry.key] = input;
    }
    expect(parsedInputs).toEqual(EXPECTED_INPUTS);

    expect(parseScalarMap(root.get("permissions") ?? [], 2, "permissions")).toEqual({
      contents: "read",
    });
    expect(parseScalarMap(root.get("concurrency") ?? [], 2, "concurrency")).toEqual({
      group: "evals-real",
      "cancel-in-progress": "false",
    });
    expect(parseScalarMap(root.get("env") ?? [], 2, "env")).toEqual({
      NEXT_TELEMETRY_DISABLED: "1",
      ONNXRUNTIME_NODE_INSTALL_CUDA: "skip",
    });

    const jobs = parseMappingEntries(root.get("jobs") ?? [], 2);
    expect(jobs.map((entry) => entry.key)).toEqual(["evals-real"]);
    const job = parseMappingEntries(jobs[0]?.block ?? [], 4);
    expect(job.map((entry) => entry.key).sort()).toEqual([
      "environment",
      "runs-on",
      "steps",
      "timeout-minutes",
    ]);
    const jobFields = Object.fromEntries(job.map((entry) => [entry.key, stripQuotes(entry.value)]));
    expect(jobFields["runs-on"]).toBe("ubuntu-latest");
    expect(jobFields.environment).toBe("evals");
    expect(jobFields["timeout-minutes"]).toBe("20");
  });

  it("references only the two eval secrets, price variables and workflow inputs", () => {
    const { text } = readWorkflow();
    const secretRefs = [...text.matchAll(/\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}/g)]
      .map((match) => match[1])
      .filter((name): name is string => name !== undefined);
    expect([...new Set(secretRefs)].sort()).toEqual([
      "EVAL_DATABASE_URL",
      "OPENROUTER_API_KEY_EVALS",
    ]);
    const secretTokens = text.match(/\bsecrets\.[A-Za-z0-9_]+/g) ?? [];
    expect(secretTokens).toHaveLength((text.match(/\bsecrets\b/g) ?? []).length);
    for (const token of secretTokens) {
      expect(["secrets.EVAL_DATABASE_URL", "secrets.OPENROUTER_API_KEY_EVALS"]).toContain(token);
    }

    const variableRefs = [...text.matchAll(/\$\{\{\s*vars\.([A-Za-z0-9_]+)\s*\}\}/g)]
      .map((match) => match[1])
      .filter((name): name is string => name !== undefined);
    expect([...new Set(variableRefs)].sort()).toEqual([
      "EVAL_LLM_PRICE_INPUT_PER_MTOK",
      "EVAL_LLM_PRICE_OUTPUT_PER_MTOK",
    ]);
    const variableTokens = text.match(/\bvars\.[A-Za-z0-9_]+/g) ?? [];
    expect(variableTokens).toHaveLength((text.match(/\bvars\b/g) ?? []).length);
    for (const token of variableTokens) {
      expect([
        "vars.EVAL_LLM_PRICE_INPUT_PER_MTOK",
        "vars.EVAL_LLM_PRICE_OUTPUT_PER_MTOK",
      ]).toContain(token);
    }

    const allExpressions = [...text.matchAll(/\$\{\{[^}]*\}\}/g)].map((match) => match[0]);
    expect(allExpressions.length).toBeGreaterThan(0);
    for (const expression of allExpressions) {
      expect(expression).toMatch(
        /^\$\{\{\s*(?:inputs\.(?:set|model|chunk_size|top_k|max_budget_usd)|secrets\.(?:EVAL_DATABASE_URL|OPENROUTER_API_KEY_EVALS)|vars\.(?:EVAL_LLM_PRICE_INPUT_PER_MTOK|EVAL_LLM_PRICE_OUTPUT_PER_MTOK))\s*\}\}$/,
      );
    }

    const inputExpressions = [...text.matchAll(/\$\{\{\s*inputs\.[A-Za-z0-9_]+\s*\}\}/g)].map(
      (match) => match[0],
    );
    expect(inputExpressions.sort()).toEqual(
      ["chunk_size", "max_budget_usd", "model", "set", "top_k"]
        .flatMap((name) => Array.from({ length: 3 }, () => `\${{ inputs.${name} }}`))
        .sort(),
    );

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
      expect(text).not.toContain(forbidden);
    }
    expect(text).not.toMatch(/\bLLM_PRICE_INPUT_PER_MTOK\b/);
    expect(text).not.toMatch(/\bLLM_PRICE_OUTPUT_PER_MTOK\b/);
    expect(text).not.toMatch(/holdout\.manifest|HOLDOUT_SECRET/i);
    expect((text.match(/\.sealed/g) ?? []).length).toBe(3);
  });

  it("runs static preflight, fetch, local-model preflight, DB deploy and evals in exact order", () => {
    const { lines } = readWorkflow();
    const root = parseTopLevel(lines);
    const jobs = parseMappingEntries(root.get("jobs") ?? [], 2);
    const job = parseMappingEntries(jobs[0]?.block ?? [], 4);
    const stepsEntry = job.find((entry) => entry.key === "steps");
    const steps = parseSteps(stepsEntry?.block ?? []);
    expect(steps).toHaveLength(10);

    expect(readStep(steps, 0)).toEqual({
      uses: "actions/checkout@v7",
      with: { "persist-credentials": "false" },
    });
    expect(readStep(steps, 1)).toEqual({
      uses: "actions/setup-node@v7",
      with: { "node-version": "24", cache: "npm" },
    });
    expect(readStep(steps, 2)).toEqual({ run: "npm ci" });
    expect(readStep(steps, 3)).toEqual({ run: "npm run build" });

    const staticPreflight = readStep(steps, 4);
    expect(staticPreflight.name).toBe("Preflight real evals (static)");
    expect(staticPreflight.env).toEqual(EXPECTED_ARGS_ENV);
    expect(Object.keys(staticPreflight).sort()).toEqual(["env", "name", "run"]);

    expect(readStep(steps, 5)).toEqual({
      run: "npm run embeddings:fetch -w @brief-a-tickets/api",
    });

    const fullPreflight = readStep(steps, 6);
    expect(fullPreflight.name).toBe("Preflight real evals (local model)");
    expect(fullPreflight.env).toEqual(EXPECTED_ARGS_ENV);
    expect(Object.keys(fullPreflight).sort()).toEqual(["env", "name", "run"]);

    expect(readStep(steps, 7)).toEqual({
      run: "npm run db:deploy",
      env: {
        DATABASE_URL: "${{ secrets.EVAL_DATABASE_URL }}",
        DIRECT_URL: "${{ secrets.EVAL_DATABASE_URL }}",
      },
    });

    const evalStep = readStep(steps, 8);
    expect(evalStep.name).toBe("Run real evals");
    expect(evalStep.env).toEqual(EXPECTED_ARGS_ENV);
    expect(Object.keys(evalStep).sort()).toEqual(["env", "name", "run"]);

    for (const [index, step] of steps.entries()) {
      const run = step.run;
      if (typeof run === "string") {
        expect(run, `step ${index + 1} run script`).not.toContain("${{");
      }
      if ([4, 6, 7, 8].includes(index)) {
        expect(step.env, `step ${index + 1} env`).toBeDefined();
      } else {
        expect(step.env, `step ${index + 1} env`).toBeUndefined();
      }
    }

    const staticScript = requiredString(staticPreflight.run, "static preflight run");
    const fullScript = requiredString(fullPreflight.run, "local model preflight run");
    const evalScript = requiredString(evalStep.run, "real evals run");
    expect(fullScript).toBe(
      evalScript.replace(
        'npm run evals:real -- "${args[@]}"',
        'npm run evals:preflight -- "${args[@]}"',
      ),
    );
    expect(staticScript.replace("args+=(--skip-local-model)\n", "")).toBe(fullScript);
    expect(staticScript).toContain('npm run evals:preflight -- "${args[@]}"');
    expect(fullScript).toContain('npm run evals:preflight -- "${args[@]}"');
    expect(evalScript).toContain('npm run evals:real -- "${args[@]}"');
    expect((staticScript.match(/--skip-local-model/g) ?? []).length).toBe(1);
    expect(fullScript).not.toContain("--skip-local-model");
    expect(evalScript).not.toContain("--skip-local-model");

    for (const [label, candidate, command] of [
      ["static preflight", staticScript, "npm run evals:preflight"],
      ["local model preflight", fullScript, "npm run evals:preflight"],
      ["eval", evalScript, "npm run evals:real"],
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
      expect(candidate.indexOf("--set")).toBeLessThan(candidate.indexOf(command));
      expect((candidate.match(/--model/g) ?? []).length).toBe(1);
      expect((candidate.match(/--chunk-size/g) ?? []).length).toBe(1);
      expect((candidate.match(/--top-k/g) ?? []).length).toBe(1);
      expect((candidate.match(/--holdout/g) ?? []).length).toBe(1);
      expect(candidate).not.toMatch(/\b(?:DATABASE_URL|DIRECT_URL)\b/);
    }

    const staticIndex = steps.findIndex((step) => step.name === "Preflight real evals (static)");
    const fetchIndex = steps.findIndex(
      (step) => step.run === "npm run embeddings:fetch -w @brief-a-tickets/api",
    );
    const fullIndex = steps.findIndex((step) => step.name === "Preflight real evals (local model)");
    const dbDeployIndex = steps.findIndex((step) => step.run === "npm run db:deploy");
    const evalIndex = steps.findIndex((step) => step.name === "Run real evals");
    expect(staticIndex).toBeGreaterThan(3);
    expect(staticIndex).toBeLessThan(fetchIndex);
    expect(fetchIndex).toBeLessThan(fullIndex);
    expect(fullIndex).toBeLessThan(dbDeployIndex);
    expect(dbDeployIndex).toBeLessThan(evalIndex);
    expect(fullIndex).toBeLessThan(dbDeployIndex);
    expect(staticIndex).toBeLessThan(dbDeployIndex);

    expect(readStep(steps, 9)).toEqual({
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
