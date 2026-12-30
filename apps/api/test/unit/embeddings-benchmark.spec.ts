import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BENCHMARK_MAX_LOAD_AND_FIRST_EMBED_MS,
  BENCHMARK_MAX_PEAK_RSS_MB,
  evaluateBenchmarkBudget,
  parseProcVmHwmBytes,
  verifyNoPrefixes,
} from "../../src/embeddings/benchmark-embeddings-model.js";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "../../../..");

function serviceBlock(yaml: string, serviceName: string): string {
  const marker = `  - type: web\n    name: ${serviceName}`;
  const start = yaml.indexOf(marker);
  if (start === -1) {
    throw new Error(`Missing service block: ${serviceName}`);
  }
  const next = yaml.indexOf("\n  - type: web", start + marker.length);
  return yaml.slice(start, next === -1 ? undefined : next);
}

describe("benchmark OS memory and budgets", () => {
  it("reads VmHWM from /proc/self/status and returns null when absent", () => {
    expect(parseProcVmHwmBytes("Name:\tnode\nVmHWM:\t  204800 kB\nVmRSS:\t 102400 kB\n")).toBe(
      204800 * 1024,
    );
    expect(parseProcVmHwmBytes("Name:\tnode\nVmRSS:\t 102400 kB\n")).toBeNull();
    expect(parseProcVmHwmBytes("VmHWM:\t not-a-number kB\n")).toBeNull();
  });

  it("fails only when peak RSS exceeds 400 MB or load plus first embedding exceeds 30 s", () => {
    const maxBytes = BENCHMARK_MAX_PEAK_RSS_MB * 1024 * 1024;
    expect(
      evaluateBenchmarkBudget({
        peakRssBytes: maxBytes,
        loadAndFirstEmbeddingMs: BENCHMARK_MAX_LOAD_AND_FIRST_EMBED_MS,
      }),
    ).toMatchObject({ passed: true, rssPassed: true, loadPassed: true });

    expect(
      evaluateBenchmarkBudget({
        peakRssBytes: maxBytes + 1,
        loadAndFirstEmbeddingMs: 1000,
      }),
    ).toMatchObject({ passed: false, rssPassed: false, loadPassed: true });

    expect(
      evaluateBenchmarkBudget({
        peakRssBytes: 100 * 1024 * 1024,
        loadAndFirstEmbeddingMs: BENCHMARK_MAX_LOAD_AND_FIRST_EMBED_MS + 1,
      }),
    ).toMatchObject({ passed: false, rssPassed: true, loadPassed: false });
  });
});

describe("benchmark no-prefix verification", () => {
  it("accepts raw query and passage calls and rejects E5-prefixed calls", () => {
    const query = "consulta de prueba";
    const passage = "documento de prueba";

    expect(verifyNoPrefixes([[query], [passage], [query]], query, passage)).toBe(true);
    expect(verifyNoPrefixes([[`query: ${query}`], [passage], [query]], query, passage)).toBe(false);
    expect(verifyNoPrefixes([[query], [`passage: ${passage}`], [query]], query, passage)).toBe(
      false,
    );
    expect(verifyNoPrefixes([[query], [passage]], query, passage)).toBe(false);
  });
});

describe("ticket 01 deploy guardrails", () => {
  it("fetches the model only in api-prod and keeps api-staging without download", () => {
    const renderYaml = readFileSync(join(REPO_ROOT, "render.yaml"), "utf8");
    const prod = serviceBlock(renderYaml, "api-prod");
    const staging = serviceBlock(renderYaml, "api-staging");

    expect(prod).toContain("npm run embeddings:fetch -w @brief-a-tickets/api");
    expect(staging).not.toContain("embeddings:fetch");
    expect(staging).toContain("key: EMBEDDINGS_PROVIDER\n        value: fake");
  });

  it("keeps the local model cache ignored by git", () => {
    const gitignore = readFileSync(join(REPO_ROOT, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^\.cache\/$/m);
  });

  it("keeps the A4 and B Render logs tracked through gitignore exceptions", () => {
    const gitignore = readFileSync(join(REPO_ROOT, ".gitignore"), "utf8");
    expect(gitignore).toContain(
      "!verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a4.log",
    );
    expect(gitignore).toContain(
      "!verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-b.log",
    );
  });

  it("runs the benchmark compiled with Node from dist instead of tsx", () => {
    const packageJson = JSON.parse(
      readFileSync(join(REPO_ROOT, "apps/api/package.json"), "utf8"),
    ) as { scripts?: Record<string, unknown> };
    const benchScript = packageJson.scripts?.["embeddings:bench"];

    expect(benchScript).toBe("node dist/embeddings/benchmark-embeddings-model.js");
    expect(benchScript).not.toContain("tsx");
  });
});
