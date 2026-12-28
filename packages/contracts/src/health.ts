import { z } from "zod";

export const healthOkSchema = z
  .object({
    db: z.literal("ok"),
    pgvector: z.literal(true),
  })
  .strict();

export type HealthOk = z.infer<typeof healthOkSchema>;
