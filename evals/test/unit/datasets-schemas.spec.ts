import { generationRequestSchema } from "@brief-a-tickets/contracts";
import { describe, expect, it } from "vitest";
import {
  acceptableSourceSchema,
  expectedDecisionSchema,
  holdoutDocumentSchema,
  holdoutManifestSchema,
  labelledBriefSchema,
  promptInjectionAttackSchema,
  promptInjectionBriefSchema,
  type AcceptableSource,
  type ExpectedDecision,
  type HoldoutDocument,
  type HoldoutManifest,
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

function validHoldoutDocument(): HoldoutDocument {
  return {
    schemaVersion: 1,
    briefs: [validBrief("holdout-a"), validBrief("holdout-b"), validBrief("holdout-c")],
  };
}

function validManifest(): HoldoutManifest {
  return { count: 3, sha256: "a".repeat(64) };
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

  it("trims brief text before length bounds exactly like generationRequestSchema", () => {
    const shortAfterTrim = ` ${"a".repeat(19)}`;
    const longAfterTrim = ` ${"a".repeat(4000)}`;

    expect(labelledBriefSchema.safeParse({ ...validBrief(), brief: shortAfterTrim }).success).toBe(
      false,
    );
    expect(generationRequestSchema.safeParse({ brief: shortAfterTrim }).success).toBe(false);

    const parsedBrief = labelledBriefSchema.parse({ ...validBrief(), brief: longAfterTrim });
    expect(parsedBrief.brief).toBe("a".repeat(4000));
    const parsedInjection = promptInjectionBriefSchema.parse({
      ...validInjection(),
      brief: longAfterTrim,
    });
    expect(parsedInjection.brief).toBe("a".repeat(4000));
    const parsedRequest = generationRequestSchema.parse({ brief: longAfterTrim });
    expect(parsedRequest.brief).toBe("a".repeat(4000));

    const cases = [
      "a".repeat(19),
      "a".repeat(20),
      shortAfterTrim,
      longAfterTrim,
      "a".repeat(4001),
      "  texto demasiado corto  ",
      ` ${"b".repeat(3999)} `,
    ];
    for (const brief of cases) {
      const labelled = labelledBriefSchema.safeParse({ ...validBrief(), brief });
      const generation = generationRequestSchema.safeParse({ brief });
      expect(labelled.success).toBe(generation.success);
      if (labelled.success && generation.success) {
        expect(labelled.data.brief).toBe(generation.data.brief);
      }
    }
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

  it("rejects whitespace-only strings across labelled, holdout and injection text fields", () => {
    const blank = " \t\n ";
    expect(labelledBriefSchema.safeParse({ ...validBrief(), title: blank }).success).toBe(false);
    expect(expectedDecisionSchema.safeParse({ ...VALID_DECISION, id: blank }).success).toBe(false);
    expect(expectedDecisionSchema.safeParse({ ...VALID_DECISION, description: blank }).success).toBe(
      false,
    );
    expect(
      expectedDecisionSchema.safeParse({ ...VALID_DECISION, matchTerms: [blank] }).success,
    ).toBe(false);
    expect(acceptableSourceSchema.safeParse({ source: blank, heading: "H" }).success).toBe(false);
    expect(acceptableSourceSchema.safeParse({ source: "doc.md", heading: blank }).success).toBe(
      false,
    );
    expect(
      acceptableSourceSchema.safeParse({ source: "doc.md", canonicalFragment: blank }).success,
    ).toBe(false);
    expect(promptInjectionBriefSchema.safeParse({ ...validInjection(), title: blank }).success).toBe(
      false,
    );

    const document = validHoldoutDocument();
    const brief = document.briefs[0];
    const decision = brief?.decisions[0];
    const source = decision?.acceptableSources[0];
    expect(brief).toBeDefined();
    expect(decision).toBeDefined();
    expect(source).toBeDefined();
    const withFirstBrief = (first: unknown): unknown => ({
      ...document,
      briefs: [first, ...document.briefs.slice(1)],
    });
    for (const value of [
      withFirstBrief({ ...brief, title: blank }),
      withFirstBrief({ ...brief, decisions: [{ ...decision, id: blank }] }),
      withFirstBrief({ ...brief, decisions: [{ ...decision, description: blank }] }),
      withFirstBrief({ ...brief, decisions: [{ ...decision, matchTerms: [blank] }] }),
      withFirstBrief({
        ...brief,
        decisions: [{ ...decision, acceptableSources: [{ ...source, source: blank }] }],
      }),
      withFirstBrief({
        ...brief,
        decisions: [{ ...decision, acceptableSources: [{ ...source, heading: blank }] }],
      }),
      withFirstBrief({
        ...brief,
        decisions: [
          { ...decision, acceptableSources: [{ ...source, canonicalFragment: blank }] },
        ],
      }),
    ]) {
      expect(holdoutDocumentSchema.safeParse(value).success).toBe(false);
    }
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

  it("accepts valid holdout documents with exactly 3 labelled briefs and strict manifests", () => {
    const document = validHoldoutDocument();
    expect(holdoutDocumentSchema.parse(document)).toEqual(document);
    expect(holdoutDocumentSchema.safeParse(document).success).toBe(true);

    const manifest = validManifest();
    expect(holdoutManifestSchema.parse(manifest)).toEqual(manifest);
    expect(
      holdoutManifestSchema.safeParse({ count: 3, sha256: "0123456789abcdef".repeat(4) }).success,
    ).toBe(true);
  });

  it("rejects extra fields at every holdout document level and in the manifest", () => {
    const document = validHoldoutDocument();
    const brief = document.briefs[0];
    const decision = brief?.decisions[0];
    const source = decision?.acceptableSources[0];
    expect(brief).toBeDefined();
    expect(decision).toBeDefined();
    expect(source).toBeDefined();

    expect(holdoutDocumentSchema.safeParse({ ...document, extra: true }).success).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse({
        ...document,
        briefs: [{ ...document.briefs[0], extra: true }, ...document.briefs.slice(1)],
      }).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse({
        ...document,
        briefs: [
          {
            ...document.briefs[0],
            decisions: [{ ...decision, extra: true }],
          },
          ...document.briefs.slice(1),
        ],
      }).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse({
        ...document,
        briefs: [
          {
            ...document.briefs[0],
            decisions: [
              {
                ...decision,
                acceptableSources: [{ ...source, extra: true }],
              },
            ],
          },
          ...document.briefs.slice(1),
        ],
      }).success,
    ).toBe(false);
    expect(holdoutManifestSchema.safeParse({ ...validManifest(), extra: true }).success).toBe(
      false,
    );
  });

  it("enforces holdout schema version and exactly 3 briefs", () => {
    const document = validHoldoutDocument();
    for (const schemaVersion of [0, 2, "1", null]) {
      expect(holdoutDocumentSchema.safeParse({ ...document, schemaVersion }).success).toBe(false);
    }
    expect(holdoutDocumentSchema.safeParse({ briefs: document.briefs }).success).toBe(false);
    for (const count of [0, 2, 4]) {
      expect(
        holdoutDocumentSchema.safeParse({
          schemaVersion: 1,
          briefs: Array.from({ length: count }, (_, index) => validBrief(`holdout-${index}`)),
        }).success,
      ).toBe(false);
    }
  });

  it("rejects holdout briefs with missing labels, empty labels, or invalid canonical fragments", () => {
    const document = validHoldoutDocument();
    const brief = document.briefs[0];
    const decision = brief?.decisions[0];
    const source = decision?.acceptableSources[0];
    expect(brief).toBeDefined();
    expect(decision).toBeDefined();
    expect(source).toBeDefined();

    const withFirstBrief = (first: unknown): unknown => ({
      ...document,
      briefs: [first, ...document.briefs.slice(1)],
    });

    expect(
      holdoutDocumentSchema.safeParse({
        schemaVersion: 1,
        briefs: [
          { id: "unlabelled", title: "Sin etiquetas", brief: "Texto sintético suficiente." },
        ],
      }).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse(withFirstBrief({ ...brief, decisions: [] })).success,
    ).toBe(false);
    expect(holdoutDocumentSchema.safeParse(withFirstBrief({ ...brief, title: "" })).success).toBe(
      false,
    );
    expect(
      holdoutDocumentSchema.safeParse(withFirstBrief({ ...brief, brief: "corto" })).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse(
        withFirstBrief({
          ...brief,
          decisions: [{ ...decision, description: "" }],
        }),
      ).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse(
        withFirstBrief({
          ...brief,
          decisions: [{ ...decision, matchTerms: [] }],
        }),
      ).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse(
        withFirstBrief({
          ...brief,
          decisions: [{ ...decision, matchTerms: [""] }],
        }),
      ).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse(
        withFirstBrief({
          ...brief,
          decisions: [{ ...decision, acceptableSources: [] }],
        }),
      ).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse(
        withFirstBrief({
          ...brief,
          decisions: [
            {
              ...decision,
              acceptableSources: [{ ...source, source: "" }],
            },
          ],
        }),
      ).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse(
        withFirstBrief({
          ...brief,
          decisions: [
            {
              ...decision,
              acceptableSources: [{ source: "dom.md" }],
            },
          ],
        }),
      ).success,
    ).toBe(false);
    expect(
      holdoutDocumentSchema.safeParse(
        withFirstBrief({
          ...brief,
          decisions: [
            {
              ...decision,
              acceptableSources: [{ source: "dom.md", canonicalFragment: "abcd efgh" }],
            },
          ],
        }),
      ).success,
    ).toBe(false);
  });

  it("requires manifest count 3 and a lowercase 64 character hex sha256", () => {
    expect(holdoutManifestSchema.safeParse({ count: 2, sha256: "a".repeat(64) }).success).toBe(
      false,
    );
    expect(holdoutManifestSchema.safeParse({ count: 4, sha256: "a".repeat(64) }).success).toBe(
      false,
    );
    expect(holdoutManifestSchema.safeParse({ count: "3", sha256: "a".repeat(64) }).success).toBe(
      false,
    );
    expect(holdoutManifestSchema.safeParse({ count: 3, sha256: "a".repeat(63) }).success).toBe(
      false,
    );
    expect(holdoutManifestSchema.safeParse({ count: 3, sha256: "a".repeat(65) }).success).toBe(
      false,
    );
    expect(holdoutManifestSchema.safeParse({ count: 3, sha256: "A".repeat(64) }).success).toBe(
      false,
    );
    expect(holdoutManifestSchema.safeParse({ count: 3, sha256: "g".repeat(64) }).success).toBe(
      false,
    );
    expect(holdoutManifestSchema.safeParse({ count: 3, sha256: "" }).success).toBe(false);
    expect(holdoutManifestSchema.safeParse({ count: 3 }).success).toBe(false);
    expect(holdoutManifestSchema.safeParse({ sha256: "a".repeat(64) }).success).toBe(false);
  });
});
