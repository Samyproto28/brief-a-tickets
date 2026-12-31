import { PrismaClient } from "@prisma/client";
import type { ChunkRepository } from "../retrieval/chunk-repository.js";
import { DocumentChunkRepository } from "../retrieval/document-chunk.repository.js";

export interface EvaluationRepositoryHandle {
  readonly repository: ChunkRepository;
  close(): Promise<void>;
}

export function createEvaluationRepository(databaseUrl: string): EvaluationRepositoryHandle {
  if (!isValidPostgresUrl(databaseUrl)) {
    throw new RangeError("Invalid evaluation database URL");
  }

  const client = new PrismaClient({ datasourceUrl: databaseUrl });
  const repository = new DocumentChunkRepository({ getClient: () => client });
  let closing: Promise<void> | undefined;

  return {
    repository,
    close(): Promise<void> {
      if (closing === undefined) {
        closing = client.$disconnect();
      }
      return closing;
    },
  };
}

function isValidPostgresUrl(value: string): boolean {
  if (typeof value !== "string" || value.length === 0) {
    return false;
  }

  try {
    const url = new URL(value);
    return (
      (url.protocol === "postgres:" || url.protocol === "postgresql:") && url.hostname.length > 0
    );
  } catch {
    return false;
  }
}
