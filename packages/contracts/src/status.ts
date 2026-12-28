import { z } from "zod";

export const statusResponseSchema = z
  .object({
    generationEnabled: z.boolean(),
    demoKeyEnabled: z.boolean(),
    byokEnabled: z.boolean(),
  })
  .strict();

export type StatusResponse = z.infer<typeof statusResponseSchema>;
