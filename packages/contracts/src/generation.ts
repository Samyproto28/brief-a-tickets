import { z } from "zod";

export const prioritySchema = z.enum(["low", "medium", "high"]);

export const generationRequestSchema = z
  .object({
    brief: z
      .string()
      .min(1)
      .transform((value) => value.trim())
      .pipe(z.string().min(20).max(4000)),
  })
  .strict();

export const citationSchema = z
  .object({
    chunkId: z.string().min(1),
    quote: z.string().min(1),
  })
  .strict();

export const ticketSchema = z
  .object({
    title: z.string().min(1),
    description: z.string().min(1),
    acceptanceCriteria: z.array(z.string().min(1)).min(1),
    edgeCases: z.array(z.string().min(1)).min(1),
    priority: prioritySchema,
    suggestedSchema: z.string().min(1),
    citations: z.array(citationSchema).min(1),
  })
  .strict();

export const ticketSetSchema = z
  .object({
    tickets: z.array(ticketSchema).min(1).max(8),
  })
  .strict();

export const generationSourceSchema = z
  .object({
    chunkId: z.string().min(1),
    source: z.string().min(1),
    heading: z.string().min(1),
    content: z.string().min(1),
  })
  .strict();

export const generationMetaSchema = z
  .object({
    promptVersion: z.string().min(1),
    model: z.string().min(1),
    retrievedChunkCount: z.number().int().min(0),
    repairAttempts: z.number().int().min(0).max(1),
  })
  .strict();

export const generationResponseSchema = z
  .object({
    tickets: z.array(ticketSchema).min(1).max(8),
    sources: z.array(generationSourceSchema),
    meta: generationMetaSchema,
  })
  .strict();

export type Priority = z.infer<typeof prioritySchema>;
export type GenerationRequest = z.infer<typeof generationRequestSchema>;
export type Citation = z.infer<typeof citationSchema>;
export type Ticket = z.infer<typeof ticketSchema>;
export type TicketSet = z.infer<typeof ticketSetSchema>;
export type GenerationSource = z.infer<typeof generationSourceSchema>;
export type GenerationMeta = z.infer<typeof generationMetaSchema>;
export type GenerationResponse = z.infer<typeof generationResponseSchema>;
