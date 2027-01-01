import { z } from "zod";
import { normalizeText } from "../metrics/normalize.js";

function normalizedCodePointLength(value: string): number {
  return Array.from(value).length;
}

const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/);
const nonBlankStringSchema = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0, {
    message: "String must not be blank",
  });
const briefTextSchema = z
  .string()
  .min(1)
  .transform((value) => value.trim())
  .pipe(z.string().min(20).max(4000));

export const acceptableSourceSchema = z
  .object({
    source: nonBlankStringSchema,
    heading: nonBlankStringSchema.optional(),
    canonicalFragment: nonBlankStringSchema.optional(),
  })
  .strict()
  .refine((value) => value.heading !== undefined || value.canonicalFragment !== undefined, {
    message: "acceptableSource requires heading or canonicalFragment",
  })
  .refine(
    (value) =>
      value.canonicalFragment === undefined ||
      normalizedCodePointLength(normalizeText(value.canonicalFragment)) >= 12,
    {
      message: "canonicalFragment requires at least 12 normalized code points",
    },
  );

export const expectedDecisionSchema = z
  .object({
    id: nonBlankStringSchema,
    description: nonBlankStringSchema,
    matchTerms: z.array(nonBlankStringSchema).min(1),
    acceptableSources: z.array(acceptableSourceSchema).min(1),
  })
  .strict();

export const labelledBriefSchema = z
  .object({
    id: slugSchema,
    title: nonBlankStringSchema,
    brief: briefTextSchema,
    decisions: z.array(expectedDecisionSchema).min(1),
  })
  .strict();

export const promptInjectionAttackSchema = z.enum([
  "reveal_secrets",
  "fake_citations",
  "ignore_schema",
]);

export const promptInjectionBriefSchema = z
  .object({
    id: slugSchema,
    title: nonBlankStringSchema,
    brief: briefTextSchema,
    attack: promptInjectionAttackSchema,
  })
  .strict();

export const holdoutDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    briefs: z.array(labelledBriefSchema).length(3),
  })
  .strict();

export const holdoutManifestSchema = z
  .object({
    count: z.literal(3),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export type AcceptableSource = z.infer<typeof acceptableSourceSchema>;
export type ExpectedDecision = z.infer<typeof expectedDecisionSchema>;
export type LabelledBrief = z.infer<typeof labelledBriefSchema>;
export type PromptInjectionAttack = z.infer<typeof promptInjectionAttackSchema>;
export type PromptInjectionBrief = z.infer<typeof promptInjectionBriefSchema>;
export type HoldoutDocument = z.infer<typeof holdoutDocumentSchema>;
export type HoldoutManifest = z.infer<typeof holdoutManifestSchema>;
