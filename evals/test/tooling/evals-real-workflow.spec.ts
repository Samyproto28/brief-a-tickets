import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const WORKFLOW_PATH = path.join(REPO_ROOT, ".github", "workflows", "evals-real.yml");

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
  EVAL_LLM_REASONING_MAX_TOKENS: "${{ vars.EVAL_LLM_REASONING_MAX_TOKENS }}",
};

const EXPECTED_ON_BLOCK = `on:
  workflow_dispatch:
    inputs:
      set:
        description: "Set de evaluación (dev|holdout)"
        required: false
        default: dev
        type: choice
        options: [dev, holdout]
      model:
        description: "ID fijado del modelo; vacío usa el default pinneado"
        required: false
        default: ""
        type: string
      chunk_size:
        description: "Tamaño de chunk; vacío usa el default vigente"
        required: false
        default: ""
        type: string
      top_k:
        description: "Top-k; vacío usa el default vigente"
        required: false
        default: ""
        type: string
      max_budget_usd:
        description: "Tope de gasto por corrida en USD"
        required: false
        default: "1.00"
        type: string`;

function readWorkflow(): { text: string; lines: readonly string[] } {
  const text = readFileSync(WORKFLOW_PATH, "utf8");
  return { text, lines: text.split(/\r?\n/) };
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function topLevelKeys(lines: readonly string[]): readonly string[] {
  const top = lines.filter((line) => line.trim().length > 0 && indentOf(line) === 0);
  for (const line of top) {
    if (!/^[A-Za-z0-9_-]+:/.test(line)) throw new Error(`Invalid top-level line: ${line}`);
  }
  return top.map((line) => line.slice(0, line.indexOf(":")));
}

function section(lines: readonly string[], key: string): string {
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (start === -1) throw new Error(`Missing top-level key: ${key}`);
  const rest = lines.slice(start);
  const next = rest.findIndex(
    (line, index) => index > 0 && line.trim().length > 0 && indentOf(line) === 0,
  );
  return (next === -1 ? rest : rest.slice(0, next)).join("\n").trimEnd();
}

function stepBlocks(lines: readonly string[]): readonly (readonly string[])[] {
  const start = lines.indexOf("    steps:");
  if (start === -1) throw new Error("Missing job steps block");
  const blocks: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim().length === 0) continue;
    if (indentOf(line) < 6) break;
    const current = blocks.at(-1);
    if (indentOf(line) === 6 && line.slice(6).startsWith("- ")) blocks.push([line]);
    else if (current === undefined || indentOf(line) < 8) {
      throw new Error(`Unexpected step line: ${line}`);
    } else current.push(line);
  }
  return blocks;
}

function fieldKeys(step: readonly string[]): readonly string[] {
  return step.flatMap((line) => {
    const key = /^(?:      - |        )([a-z-]+):/.exec(line)?.[1];
    return key === undefined ? [] : [key];
  });
}

function runOf(step: readonly string[]): string | undefined {
  const index = step.findIndex((line) => /^(?:      - |        )run:/.test(line));
  const line = index === -1 ? undefined : step[index];
  const match = line === undefined ? null : /^(?:      - |        )run: (.+)$/.exec(line);
  const value = match?.[1];
  if (value === undefined) return undefined;
  if (value !== "|") return value;
  const scriptLines: string[] = [];
  for (const nested of step.slice(index + 1)) {
    if (indentOf(nested) < 10) break;
    scriptLines.push(nested.slice(10));
  }
  return `${scriptLines.join("\n")}\n`;
}

function envOf(step: readonly string[]): Record<string, string> | undefined {
  const index = step.findIndex((line) => line === "        env:");
  if (index === -1) return undefined;
  const env: Record<string, string> = {};
  for (const line of step.slice(index + 1)) {
    if (indentOf(line) < 10) break;
    const match = /^          ([A-Za-z0-9_]+): (.+)$/.exec(line);
    if (match?.[1] === undefined || match[2] === undefined) {
      throw new Error(`Unexpected env line: ${line}`);
    }
    env[match[1]] = match[2];
  }
  return env;
}

function stepAt(steps: readonly (readonly string[])[], index: number): readonly string[] {
  const step = steps[index];
  if (step === undefined) throw new Error(`Missing workflow step ${index + 1}`);
  return step;
}

function requiredString(value: string | undefined, label: string): string {
  if (value === undefined) throw new Error(`${label} must be a string`);
  return value;
}

describe("manual real evals workflow", () => {
  it("exists with the expected manual trigger, exact inputs, permissions, concurrency, env and job", () => {
    expect(existsSync(WORKFLOW_PATH)).toBe(true);
    const { text, lines } = readWorkflow();
    expect([...topLevelKeys(lines)].sort()).toEqual([
      "concurrency",
      "env",
      "jobs",
      "name",
      "on",
      "permissions",
    ]);
    expect(lines.find((line) => line.startsWith("name:"))).toBe("name: Evals reales");

    const onBlock = section(lines, "on");
    expect(onBlock).toBe(EXPECTED_ON_BLOCK);
    const onLines = onBlock.split("\n");
    expect(onLines.filter((line) => indentOf(line) === 2)).toEqual(["  workflow_dispatch:"]);
    expect(onLines.filter((line) => indentOf(line) === 4)).toEqual(["    inputs:"]);
    expect(
      onLines.filter((line) => indentOf(line) === 6).map((line) => line.trim().slice(0, -1)),
    ).toEqual(["set", "model", "chunk_size", "top_k", "max_budget_usd"]);
    expect(text).not.toMatch(
      /^\s*(?:pull_request|push|schedule|workflow_call|workflow_run|release|repository_dispatch):/m,
    );

    expect(section(lines, "permissions")).toBe("permissions:\n  contents: read");
    expect(section(lines, "concurrency")).toBe(
      "concurrency:\n  group: evals-real\n  cancel-in-progress: false",
    );
    expect(section(lines, "env")).toBe(
      'env:\n  NEXT_TELEMETRY_DISABLED: "1"\n  ONNXRUNTIME_NODE_INSTALL_CUDA: "skip"',
    );

    const job = section(lines, "jobs").split("\n");
    expect(job.filter((line) => indentOf(line) === 2)).toEqual(["  evals-real:"]);
    expect(
      job
        .filter((line) => indentOf(line) === 4)
        .map((line) => line.trim())
        .sort(),
    ).toEqual(["environment: evals", "runs-on: ubuntu-latest", "steps:", "timeout-minutes: 20"]);
  });

  it("references only the two eval secrets, price and reasoning variables and workflow inputs", () => {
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
      "EVAL_LLM_REASONING_MAX_TOKENS",
    ]);
    const variableTokens = text.match(/\bvars\.[A-Za-z0-9_]+/g) ?? [];
    expect(variableTokens).toHaveLength((text.match(/\bvars\b/g) ?? []).length);
    for (const token of variableTokens) {
      expect([
        "vars.EVAL_LLM_PRICE_INPUT_PER_MTOK",
        "vars.EVAL_LLM_PRICE_OUTPUT_PER_MTOK",
        "vars.EVAL_LLM_REASONING_MAX_TOKENS",
      ]).toContain(token);
    }

    const allExpressions = [...text.matchAll(/\$\{\{[^}]*\}\}/g)].map((match) => match[0]);
    expect(allExpressions.length).toBeGreaterThan(0);
    for (const expression of allExpressions) {
      expect(expression).toMatch(
        /^\$\{\{\s*(?:inputs\.(?:set|model|chunk_size|top_k|max_budget_usd)|secrets\.(?:EVAL_DATABASE_URL|OPENROUTER_API_KEY_EVALS)|vars\.(?:EVAL_LLM_PRICE_INPUT_PER_MTOK|EVAL_LLM_PRICE_OUTPUT_PER_MTOK|EVAL_LLM_REASONING_MAX_TOKENS))\s*\}\}$/,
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
    const steps = stepBlocks(lines);
    expect(steps).toHaveLength(10);

    const expectedFields = [
      ["uses", "with"],
      ["uses", "with"],
      ["run"],
      ["run"],
      ["name", "env", "run"],
      ["run"],
      ["name", "env", "run"],
      ["run", "env"],
      ["name", "env", "run"],
      ["name", "if", "uses", "with"],
    ];
    for (const [index, fields] of expectedFields.entries()) {
      expect(fieldKeys(stepAt(steps, index)), `step ${index + 1} fields`).toEqual(fields);
    }
    expect(stepAt(steps, 0).join("\n")).toBe(
      "      - uses: actions/checkout@v7\n        with:\n          persist-credentials: false",
    );
    expect(stepAt(steps, 1).join("\n")).toBe(
      '      - uses: actions/setup-node@v7\n        with:\n          node-version: "24"\n          cache: npm',
    );
    expect(runOf(stepAt(steps, 2))).toBe("npm ci");
    expect(runOf(stepAt(steps, 3))).toBe("npm run build");
    expect(runOf(stepAt(steps, 5))).toBe("npm run embeddings:fetch -w @brief-a-tickets/api");
    expect(stepAt(steps, 9).join("\n")).toBe(
      [
        "      - name: Upload eval reports",
        "        if: always()",
        "        uses: actions/upload-artifact@v7",
        "        with:",
        "          name: evals-real-report",
        "          path: evals/reports/",
        '          "if-no-files-found": ignore',
      ].join("\n"),
    );

    for (const [index, step] of steps.entries()) {
      const run = runOf(step);
      if (run !== undefined) {
        expect(run, `step ${index + 1} run script`).not.toContain("${{");
      }
      if ([4, 6, 7, 8].includes(index)) {
        expect(envOf(step), `step ${index + 1} env`).toBeDefined();
      } else {
        expect(envOf(step), `step ${index + 1} env`).toBeUndefined();
      }
    }
    for (const index of [4, 6, 8]) {
      expect(envOf(stepAt(steps, index)), `step ${index + 1} env`).toEqual(EXPECTED_ARGS_ENV);
      expect(envOf(stepAt(steps, index))?.EVAL_LLM_REASONING_MAX_TOKENS).toBe(
        "${{ vars.EVAL_LLM_REASONING_MAX_TOKENS }}",
      );
    }
    expect(envOf(stepAt(steps, 7)), "db:deploy env").toEqual({
      DATABASE_URL: "${{ secrets.EVAL_DATABASE_URL }}",
      DIRECT_URL: "${{ secrets.EVAL_DATABASE_URL }}",
    });

    const step4 = stepAt(steps, 4).join("\n");
    const step6 = stepAt(steps, 6).join("\n");
    const step8 = stepAt(steps, 8).join("\n");
    expect(step4).toContain("      - name: Preflight real evals (static)\n");
    expect(step6).toContain("      - name: Preflight real evals (local model)\n");
    expect(step8).toContain("      - name: Run real evals\n");
    const staticScript = requiredString(runOf(stepAt(steps, 4)), "static preflight run");
    const fullScript = requiredString(runOf(stepAt(steps, 6)), "local model preflight run");
    const evalScript = requiredString(runOf(stepAt(steps, 8)), "real evals run");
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

    const staticIndex = steps.findIndex((step) =>
      step.join("\n").includes("- name: Preflight real evals (static)"),
    );
    const fetchIndex = steps.findIndex(
      (step) => runOf(step) === "npm run embeddings:fetch -w @brief-a-tickets/api",
    );
    const fullIndex = steps.findIndex((step) =>
      step.join("\n").includes("- name: Preflight real evals (local model)"),
    );
    const dbDeployIndex = steps.findIndex((step) => runOf(step) === "npm run db:deploy");
    const evalIndex = steps.findIndex((step) => step.join("\n").includes("- name: Run real evals"));
    expect(staticIndex).toBeGreaterThan(3);
    expect(staticIndex).toBeLessThan(fetchIndex);
    expect(fetchIndex).toBeLessThan(fullIndex);
    expect(fullIndex).toBeLessThan(dbDeployIndex);
    expect(dbDeployIndex).toBeLessThan(evalIndex);
    expect(fullIndex).toBeLessThan(dbDeployIndex);
    expect(staticIndex).toBeLessThan(dbDeployIndex);
  });
});
