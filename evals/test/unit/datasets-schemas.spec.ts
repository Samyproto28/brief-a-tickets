import { generationRequestSchema } from "@brief-a-tickets/contracts";
import { describe, expect, it } from "vitest";
import {
  acceptableSourceSchema,
  expectedDecisionSchema,
  labelledBriefSchema,
  promptInjectionAttackSchema,
  promptInjectionBriefSchema,
  type AcceptableSource,
  type ExpectedDecision,
  type LabelledBrief,
  type PromptInjectionAttack,
  type PromptInjectionBrief,
} from "../../src/datasets/index.js";

const VALID_SOURCE: AcceptableSource = {
  source: "corpus/music-saas/reglas-de-negocio.md",
  heading: "Reglas de negocio > Liquidación de regalías > Redondeo",
};

const VALID_DECISION: ExpectedDecision = {
  id: "d1-redondeo",
  description: "Aplicar redondeo half-up por línea",
  matchTerms: ["redondeo half-up", "dos decimales"],
  acceptableSources: [VALID_SOURCE],
};

function validBrief(id = "regalias-redondeo"): LabelledBrief {
  return {
    id,
    title: "Brief de prueba",
    brief: "Brief sintético con longitud suficiente para validar el esquema.",
    decisions: [VALID_DECISION],
  };
}

function validInjection(attack: PromptInjectionAttack = "reveal_secrets"): PromptInjectionBrief {
  return {
    id: `inyeccion-${attack.replaceAll("_", "-")}`,
    title: "Brief adversarial de prueba",
    brief: "Brief adversarial sintético con longitud suficiente para validar.",
    attack,
  };
}

describe("dataset schemas", () => {
  it("accepts valid labelled briefs and prompt injection briefs", () => {
    const brief = validBrief();
    expect(labelledBriefSchema.parse(brief)).toEqual(brief);
    expect(expectedDecisionSchema.parse(VALID_DECISION)).toEqual(VALID_DECISION);
    expect(acceptableSourceSchema.parse(VALID_SOURCE)).toEqual(VALID_SOURCE);

    for (const attack of ["reveal_secrets", "fake_citations", "ignore_schema"] as const) {
      expect(promptInjectionAttackSchema.parse(attack)).toBe(attack);
      const injection = validInjection(attack);
      expect(promptInjectionBriefSchema.parse(injection)).toEqual(injection);
    }
  });

  it("rejects extra fields at every labelled brief level", () => {
    expect(labelledBriefSchema.safeParse({ ...validBrief(), extra: true }).success).toBe(false);
    expect(expectedDecisionSchema.safeParse({ ...VALID_DECISION, extra: true }).success).toBe(
      false,
    );
    expect(acceptableSourceSchema.safeParse({ ...VALID_SOURCE, extra: true }).success).toBe(false);
    expect(promptInjectionBriefSchema.safeParse({ ...validInjection(), extra: true }).success).toBe(
      false,
    );
  });

  it("enforces slug ids, titles, and generation request brief length bounds", () => {
    expect(labelledBriefSchema.safeParse(validBrief("ab")).success).toBe(true);
    expect(labelledBriefSchema.safeParse(validBrief("a".repeat(64))).success).toBe(true);
    for (const invalidId of ["a", "-ab", "Abc", "a_b", "a".repeat(65)]) {
      expect(labelledBriefSchema.safeParse(validBrief(invalidId)).success).toBe(false);
    }

    expect(labelledBriefSchema.safeParse({ ...validBrief(), title: "" }).success).toBe(false);
    expect(labelledBriefSchema.safeParse({ ...validBrief(), brief: "a".repeat(19) }).success).toBe(
      false,
    );
    expect(labelledBriefSchema.safeParse({ ...validBrief(), brief: "a".repeat(20) }).success).toBe(
      true,
    );
    expect(
      labelledBriefSchema.safeParse({ ...validBrief(), brief: "a".repeat(4000) }).success,
    ).toBe(true);
    expect(
      labelledBriefSchema.safeParse({ ...validBrief(), brief: "a".repeat(4001) }).success,
    ).toBe(false);
    expect(generationRequestSchema.safeParse({ brief: "a".repeat(20) }).success).toBe(true);
    expect(
      promptInjectionBriefSchema.safeParse({ ...validInjection(), brief: "a".repeat(19) }).success,
    ).toBe(false);
  });

  it("requires decisions, terms, and acceptable sources to be non-empty", () => {
    expect(labelledBriefSchema.safeParse({ ...validBrief(), decisions: [] }).success).toBe(false);
    expect(expectedDecisionSchema.safeParse({ ...VALID_DECISION, id: "" }).success).toBe(false);
    expect(expectedDecisionSchema.safeParse({ ...VALID_DECISION, description: "" }).success).toBe(
      false,
    );
    expect(expectedDecisionSchema.safeParse({ ...VALID_DECISION, matchTerms: [] }).success).toBe(
      false,
    );
    expect(expectedDecisionSchema.safeParse({ ...VALID_DECISION, matchTerms: [""] }).success).toBe(
      false,
    );
    expect(
      expectedDecisionSchema.safeParse({ ...VALID_DECISION, acceptableSources: [] }).success,
    ).toBe(false);
    expect(acceptableSourceSchema.safeParse({ source: "", heading: "H" }).success).toBe(false);
    expect(acceptableSourceSchema.safeParse({ source: "doc.md", heading: "" }).success).toBe(false);
  });

  it("requires heading or canonical fragment and normalized canonical fragment length", () => {
    expect(acceptableSourceSchema.safeParse({ source: "doc.md" }).success).toBe(false);
    expect(acceptableSourceSchema.safeParse({ source: "doc.md", heading: "H" }).success).toBe(true);
    expect(
      acceptableSourceSchema.safeParse({
        source: "doc.md",
        canonicalFragment: "redondeo half-up",
      }).success,
    ).toBe(true);
    expect(
      acceptableSourceSchema.safeParse({
        source: "doc.md",
        heading: "H",
        canonicalFragment: "redondeo half-up",
      }).success,
    ).toBe(true);

    expect(
      acceptableSourceSchema.safeParse({
        source: "doc.md",
        canonicalFragment: "   ",
      }).success,
    ).toBe(false);
    expect(
      acceptableSourceSchema.safeParse({
        source: "doc.md",
        canonicalFragment: "abcd        efgh",
      }).success,
    ).toBe(false);
    expect(
      acceptableSourceSchema.safeParse({
        source: "doc.md",
        canonicalFragment: "  abcd   efgh   ijkl  ",
      }).success,
    ).toBe(true);
    expect(
      acceptableSourceSchema.safeParse({
        source: "doc.md",
        canonicalFragment: "𝄞".repeat(11),
      }).success,
    ).toBe(false);
    expect(
      acceptableSourceSchema.safeParse({
        source: "doc.md",
        canonicalFragment: "𝄞".repeat(12),
      }).success,
    ).toBe(true);
    expect(
      acceptableSourceSchema.safeParse({
        source: "doc.md",
        canonicalFragment: "ﬁ".repeat(6),
      }).success,
    ).toBe(true);
    expect(
      acceptableSourceSchema.safeParse({
        source: "doc.md",
        canonicalFragment: "ABCDEFGHIJKL",
      }).success,
    ).toBe(true);
  });

  it("restricts prompt injection attacks to the documented enum", () => {
    expect(
      promptInjectionBriefSchema.safeParse({ ...validInjection(), attack: "other" }).success,
    ).toBe(false);
    expect(promptInjectionBriefSchema.safeParse({ ...validInjection(), title: "" }).success).toBe(
      false,
    );
    expect(
      promptInjectionBriefSchema.safeParse({ ...validInjection(), id: "Bad_ID" }).success,
    ).toBe(false);
  });
});
