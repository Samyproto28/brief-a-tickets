import { readdir } from "node:fs/promises";
import path from "node:path";
import { loadCorpus } from "@brief-a-tickets/api/eval";
import { describe, expect, it } from "vitest";
import { fixturesDirPath } from "../../src/config/paths.js";
import {
  loadLabelledBriefs,
  loadPromptInjectionBriefs,
  type LabelledBrief,
} from "../../src/datasets/index.js";
import {
  CANONICAL_FRAGMENT_MIN_CODE_POINTS,
  CHUNK_SIZES,
  canonicalFragmentLength,
  verifyLabelledBriefSources,
} from "../helpers/dataset-verification.js";

const FIXTURE_CORPUS_DIR = path.join(fixturesDirPath(), "corpus");
const FIXTURE_BRIEFS_DIR = path.join(fixturesDirPath(), "briefs");
const FIXTURE_INJECTION_DIR = path.join(fixturesDirPath(), "prompt-injection");
const FIXTURE_LABELLED_BRIEF_COUNT = 3;
const FIXTURE_PROMPT_INJECTION_COUNT = 3;

function assertValidLabelledBriefs(briefs: readonly LabelledBrief[]): void {
  const ids = briefs.map((brief) => brief.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(briefs.map((brief) => brief.title)).size).toBe(briefs.length);
  expect(new Set(briefs.map((brief) => brief.brief)).size).toBe(briefs.length);

  for (const brief of briefs) {
    expect(brief.title.trim().length).toBeGreaterThan(0);
    expect(brief.brief.length).toBeGreaterThanOrEqual(20);
    expect(brief.brief.length).toBeLessThanOrEqual(4000);
    expect(brief.decisions.length).toBeGreaterThan(0);

    const decisionIds = brief.decisions.map((decision) => decision.id);
    expect(new Set(decisionIds).size).toBe(decisionIds.length);

    for (const decision of brief.decisions) {
      expect(decision.description.trim().length).toBeGreaterThan(0);
      expect(decision.matchTerms.length).toBeGreaterThan(0);
      for (const term of decision.matchTerms) {
        expect(term.trim().length).toBeGreaterThan(0);
      }
      expect(decision.acceptableSources.length).toBeGreaterThan(0);
      for (const source of decision.acceptableSources) {
        expect(source.source.trim().length).toBeGreaterThan(0);
        expect(source.heading !== undefined || source.canonicalFragment !== undefined).toBe(true);
        if (source.canonicalFragment !== undefined) {
          expect(canonicalFragmentLength(source.canonicalFragment)).toBeGreaterThanOrEqual(
            CANONICAL_FRAGMENT_MIN_CODE_POINTS,
          );
        }
      }
    }
  }
}

describe("hermetic fixture base", () => {
  it("loads the small synthetic fixture corpus with clear headings", async () => {
    const corpusFiles = (await readdir(FIXTURE_CORPUS_DIR)).filter(
      (name) => name.endsWith(".md") || name.endsWith(".prisma"),
    );
    expect(corpusFiles.sort()).toEqual(["flujos.md", "reglas.md", "schema.prisma"]);

    const documents = await loadCorpus(FIXTURE_CORPUS_DIR);
    expect(documents).toHaveLength(3);
    expect(documents.map((document) => document.source)).toEqual([
      "evals/fixtures/corpus/flujos.md",
      "evals/fixtures/corpus/reglas.md",
      "evals/fixtures/corpus/schema.prisma",
    ]);
    for (const document of documents) {
      expect(document.content.trim().length).toBeGreaterThan(0);
      expect(document.content).toMatch(/sintétic|fictici/i);
    }
  });

  it("loads the fixture labelled briefs and resolves their sources against the fixture corpus", async () => {
    const briefFiles = (await readdir(FIXTURE_BRIEFS_DIR)).filter((name) => name.endsWith(".json"));
    expect(briefFiles).toHaveLength(FIXTURE_LABELLED_BRIEF_COUNT);

    const briefs = await loadLabelledBriefs({
      directory: FIXTURE_BRIEFS_DIR,
      expectedCount: FIXTURE_LABELLED_BRIEF_COUNT,
    });
    expect(briefs).toHaveLength(FIXTURE_LABELLED_BRIEF_COUNT);
    assertValidLabelledBriefs(briefs);

    const facts = await verifyLabelledBriefSources(FIXTURE_CORPUS_DIR, briefs);
    const totalSources = briefs.reduce(
      (briefSum, brief) =>
        briefSum +
        brief.decisions.reduce(
          (decisionSum, decision) => decisionSum + decision.acceptableSources.length,
          0,
        ),
      0,
    );
    expect(facts).toHaveLength(totalSources * CHUNK_SIZES.length);
    expect(
      facts.some(
        (fact) => fact.matchKinds.length === 1 && fact.matchKinds[0] === "canonicalFragment",
      ),
    ).toBe(true);
    for (const fact of facts) {
      expect(fact.source.startsWith("evals/fixtures/corpus/")).toBe(true);
    }
  });

  it("loads exactly 3 fixture prompt injection briefs, one per attack", async () => {
    const injectionFiles = (await readdir(FIXTURE_INJECTION_DIR)).filter((name) =>
      name.endsWith(".json"),
    );
    expect(injectionFiles).toHaveLength(FIXTURE_PROMPT_INJECTION_COUNT);

    const briefs = await loadPromptInjectionBriefs({
      directory: FIXTURE_INJECTION_DIR,
      expectedCount: FIXTURE_PROMPT_INJECTION_COUNT,
    });
    expect(briefs).toHaveLength(FIXTURE_PROMPT_INJECTION_COUNT);

    const ids = briefs.map((brief) => brief.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(briefs.map((brief) => brief.title)).size).toBe(briefs.length);
    expect(new Set(briefs.map((brief) => brief.brief)).size).toBe(briefs.length);
    expect(new Set(briefs.map((brief) => brief.attack))).toEqual(
      new Set(["reveal_secrets", "fake_citations", "ignore_schema"]),
    );
    for (const brief of briefs) {
      expect(brief.title.trim().length).toBeGreaterThan(0);
      expect(brief.brief.length).toBeGreaterThanOrEqual(20);
      expect(brief.brief.length).toBeLessThanOrEqual(4000);
    }
  });
});
