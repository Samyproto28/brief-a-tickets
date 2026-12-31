import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FakeEmbeddingsProvider,
  IngestionService,
  PROMPT_VERSION,
  RetrievalService,
} from "@brief-a-tickets/api/eval";
import { beforeAll, describe, expect, it } from "vitest";
import { resolvePricing } from "../../src/budget/index.js";
import { createCheckClock } from "../../src/runner/clock.js";
import { InMemoryChunkRepository } from "../../src/runner/in-memory-repository.js";
import {
  NEGATIVE_CHECK_IDS,
  NEGATIVE_LEAK_SENTINEL,
  runNegativeChecks,
  summarizeNegativeChecks,
  type NegativeCheckOutcome,
  type NegativeChecksInput,
} from "../../src/runner/negative-checks.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const FIXTURES_ROOT = path.join(REPO_ROOT, "evals", "fixtures");
const MODEL = "eval/fake-check-model";
const NEGATIVE_TEMP_PREFIX = `brief-a-tickets-evals-negative-${process.pid}-`;

function listOwnNegativeTempDirs(): readonly string[] {
  return readdirSync(tmpdir())
    .filter((name) => name.startsWith(NEGATIVE_TEMP_PREFIX))
    .sort();
}

async function createNegativeChecksInput(): Promise<NegativeChecksInput> {
  const embeddings = new FakeEmbeddingsProvider();
  const repository = new InMemoryChunkRepository();
  const ingestion = new IngestionService(embeddings, repository, {
    chunkSize: 500,
    chunkOverlap: 75,
  });
  await ingestion.ingestCorpus(path.join(FIXTURES_ROOT, "corpus"));
  const retrieval = new RetrievalService(embeddings, repository, 20);
  const pricing = resolvePricing({
    model: MODEL,
    env: {
      EVAL_LLM_PRICE_INPUT_PER_MTOK: "0.2",
      EVAL_LLM_PRICE_OUTPUT_PER_MTOK: "0.8",
    },
  });
  return {
    fixturesRoot: FIXTURES_ROOT,
    retrieval,
    pricing,
    clock: createCheckClock(),
    reportConfig: {
      mode: "check",
      set: "dev",
      model: MODEL,
      promptVersion: PROMPT_VERSION,
      chunkSize: 500,
      chunkOverlap: 75,
      topK: 20,
      embedding: {
        provider: "fake",
        model: "fake-embeddings-v1",
        dimension: 384,
        costUsdPerMtok: "0",
      },
      prices: { inputUsdPerMtok: "0.2", outputUsdPerMtok: "0.8" },
      maxBudgetUsd: "10.000000000",
      maxTickets: 8,
      maxOutputTokens: 3500,
      concurrency: 1,
    },
  };
}

describe("negative checks", () => {
  let outcomes: readonly NegativeCheckOutcome[] = [];
  let tempBefore: readonly string[] = [];

  beforeAll(async () => {
    tempBefore = listOwnNegativeTempDirs();
    outcomes = await runNegativeChecks(await createNegativeChecksInput());
  });

  it("runs exactly the eight stable IDs in deterministic sorted order", () => {
    expect(outcomes.map((outcome) => outcome.id)).toEqual([...NEGATIVE_CHECK_IDS]);
    expect(outcomes).toEqual(NEGATIVE_CHECK_IDS.map((id) => ({ id, rejected: true })));
  });

  for (const id of NEGATIVE_CHECK_IDS) {
    it(`rejects ${id}`, () => {
      expect(outcomes.find((outcome) => outcome.id === id)).toEqual({ id, rejected: true });
    });
  }

  it("cleans up temp holdout directories and does not serialize the leak sentinel", () => {
    expect(listOwnNegativeTempDirs()).toEqual(tempBefore);
    expect(JSON.stringify(outcomes)).not.toContain(NEGATIVE_LEAK_SENTINEL);
  });
});

describe("summarizeNegativeChecks", () => {
  it("drops non-rejected outcomes and reports failed and missing IDs", () => {
    const outcomes: readonly NegativeCheckOutcome[] = NEGATIVE_CHECK_IDS.map((id) => ({
      id,
      rejected: id !== "injection_leak" && id !== "manifest_missing",
    }));

    const summary = summarizeNegativeChecks(outcomes);
    expect(summary.allRejected).toBe(false);
    expect(summary.failedIds).toEqual(["injection_leak", "manifest_missing"]);
    expect(summary.rejectedCount).toBe(6);
    expect(summary.total).toBe(8);
    expect(summary.entries.map((entry) => entry.id)).not.toContain("injection_leak");
    expect(summary.entries.map((entry) => entry.id)).not.toContain("manifest_missing");
    expect(summary.entries.every((entry) => entry.rejected)).toBe(true);

    const missing = summarizeNegativeChecks(
      outcomes.filter((outcome) => outcome.id !== "manifest_wrong_hash"),
    );
    expect(missing.failedIds).toContain("manifest_wrong_hash");
    expect(missing.allRejected).toBe(false);
  });
});
