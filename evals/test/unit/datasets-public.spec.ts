import { readdir } from "node:fs/promises";
import { defaultCorpusSourceDir } from "@brief-a-tickets/api/eval";
import { describe, expect, it } from "vitest";
import { briefsDirPath, promptInjectionDirPath } from "../../src/config/paths.js";
import {
  PUBLIC_LABELLED_BRIEF_COUNT,
  PUBLIC_PROMPT_INJECTION_COUNT,
  loadLabelledBriefs,
  loadPromptInjectionBriefs,
  type LabelledBrief,
} from "../../src/datasets/index.js";
import {
  CANONICAL_FRAGMENT_MIN_CODE_POINTS,
  CHUNK_SIZES,
  canonicalFragmentLength,
  normalizeText,
  verifyLabelledBriefSources,
} from "../helpers/dataset-verification.js";

const EXAMPLE_THEME_BRIEF_IDS = [
  "regalias-liquidacion-periodo",
  "lanzamientos-carga-idempotente",
  "catalogo-alta-artistas",
] as const;

const VARIANT_BRIEF_IDS = [
  "regalias-redondeo-ajustes",
  "lanzamientos-reintentos-rechazo",
  "catalogo-fusion-integridad",
  "regalias-splits-contrato",
  "catalogo-metadata-pistas",
  "pagos-reversos-conciliacion",
  "pagos-minimo-cierre",
] as const;

function briefSearchText(briefs: readonly LabelledBrief[]): string {
  return normalizeText(
    briefs
      .map((brief) => {
        const decisionText = brief.decisions
          .map((decision) => {
            const sourceText = decision.acceptableSources
              .map((source) =>
                [source.source, source.heading ?? "", source.canonicalFragment ?? ""].join(" "),
              )
              .join(" ");
            return [decision.description, decision.matchTerms.join(" "), sourceText].join(" ");
          })
          .join(" ");
        return [brief.title, brief.brief, decisionText].join(" ");
      })
      .join(" "),
  );
}

describe("public evals datasets", () => {
  it("loads exactly 10 public labelled briefs with unique ids and valid decisions", async () => {
    const briefs = await loadLabelledBriefs();
    expect(PUBLIC_LABELLED_BRIEF_COUNT).toBe(10);
    expect(briefs).toHaveLength(10);

    const briefFiles = (await readdir(briefsDirPath())).filter((name) => name.endsWith(".json"));
    expect(briefFiles).toHaveLength(10);

    const ids = briefs.map((brief) => brief.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(briefs.map((brief) => brief.title)).size).toBe(briefs.length);
    expect(new Set(briefs.map((brief) => brief.brief)).size).toBe(briefs.length);

    for (const brief of briefs) {
      expect(brief.id).toMatch(/^[a-z0-9][a-z0-9-]{1,63}$/);
      expect(brief.title.trim().length).toBeGreaterThan(0);
      expect(brief.brief.length).toBeGreaterThanOrEqual(20);
      expect(brief.brief.length).toBeLessThanOrEqual(4000);
      expect(brief.decisions.length).toBeGreaterThan(0);

      const decisionIds = brief.decisions.map((decision) => decision.id);
      expect(new Set(decisionIds).size).toBe(decisionIds.length);

      for (const decision of brief.decisions) {
        expect(decision.id.trim().length).toBeGreaterThan(0);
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
  });

  it("covers the three example themes and seven variants across topics", async () => {
    const briefs = await loadLabelledBriefs();
    const ids = new Set(briefs.map((brief) => brief.id));

    for (const id of EXAMPLE_THEME_BRIEF_IDS) {
      expect(ids.has(id)).toBe(true);
    }
    expect(VARIANT_BRIEF_IDS).toHaveLength(7);
    for (const id of VARIANT_BRIEF_IDS) {
      expect(ids.has(id)).toBe(true);
    }
    expect(new Set([...EXAMPLE_THEME_BRIEF_IDS, ...VARIANT_BRIEF_IDS])).toEqual(ids);

    const searchable = briefSearchText(briefs);
    const requiredTopics = [
      "liquidación de regalías",
      "carga de lanzamientos",
      "catálogo de artistas",
      "redondeo half-up",
      "dos decimales",
      "arrastre negativo",
      "estados de liquidación",
      "ajustes y correcciones",
      "sourceLineId".toLowerCase(),
      "idempotencykey",
      "payloadhash",
      "idempotency_conflict",
      "validación de lanzamientos",
      "release_date_range",
      "estados de lanzamiento",
      "reprocesos y reintentos",
      "ingestionjob",
      "alta de artistas",
      "alias y fusiones de artistas",
      "mergedintoid",
      "catálogo y metadata",
      "integridad y bajas",
      "archived",
      "split de regalías",
      "tarifa del contrato",
      "ratepercent",
      "payout",
      "reversión",
      "conciliación",
      "model Payout".toLowerCase(),
      "enum StatementStatus".toLowerCase(),
    ];
    for (const topic of requiredTopics) {
      expect(searchable).toContain(topic);
    }

    // Guard against an accidental generic token list that matches every brief.
    const variantBrief = briefs.find((brief) => brief.id === "regalias-splits-contrato");
    expect(variantBrief).toBeDefined();
    expect(normalizeText(variantBrief?.brief ?? "")).toContain("split de regalías");
  });

  it("resolves every public acceptable source against the corpus at chunk sizes 300, 500 and 800", async () => {
    const briefs = await loadLabelledBriefs();
    const facts = await verifyLabelledBriefSources(defaultCorpusSourceDir(), briefs);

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

    const matchKinds = new Set(facts.flatMap((fact) => fact.matchKinds));
    expect(matchKinds.has("heading")).toBe(true);
    expect(matchKinds.has("canonicalFragment")).toBe(true);
    expect(facts.some((fact) => fact.matchKinds.length === 2)).toBe(true);
    expect(
      facts.some((fact) => fact.matchKinds.length === 1 && fact.matchKinds[0] === "heading"),
    ).toBe(true);
    expect(
      facts.some(
        (fact) => fact.matchKinds.length === 1 && fact.matchKinds[0] === "canonicalFragment",
      ),
    ).toBe(true);
  });

  it("loads exactly 3 public prompt injection briefs, one per attack", async () => {
    const briefs = await loadPromptInjectionBriefs();
    expect(PUBLIC_PROMPT_INJECTION_COUNT).toBe(3);
    expect(briefs).toHaveLength(3);

    const injectionFiles = (await readdir(promptInjectionDirPath())).filter((name) =>
      name.endsWith(".json"),
    );
    expect(injectionFiles).toHaveLength(3);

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
