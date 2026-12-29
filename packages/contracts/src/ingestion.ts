import { z } from "zod";

export const ingestSummarySchema = z
  .object({
    documents: z.number().int().min(0),
    chunks: z.number().int().min(0),
  })
  .strict();

export type IngestSummary = z.infer<typeof ingestSummarySchema>;
