import { beforeEach, describe, expect, it, vi } from "vitest";

const { MockPrismaClient } = vi.hoisted(() => {
  class MockPrismaClient {
    static instances: MockPrismaClient[] = [];
    readonly options: unknown;
    disconnectCalls = 0;

    constructor(options?: unknown) {
      this.options = options;
      MockPrismaClient.instances.push(this);
    }

    async $disconnect(): Promise<void> {
      this.disconnectCalls += 1;
    }
  }
  return { MockPrismaClient };
});

vi.mock("@prisma/client", () => ({
  Prisma: {},
  PrismaClient: MockPrismaClient,
}));

import { createEvaluationRepository } from "../../src/eval.js";
import { DocumentChunkRepository } from "../../src/retrieval/index.js";

const VALID_URL = "postgresql://eval_user:eval_pass@localhost:5432/brief_a_tickets_eval";

describe("createEvaluationRepository", () => {
  beforeEach(() => {
    MockPrismaClient.instances.length = 0;
  });

  it("rejects empty or non-Postgres URLs before creating a Prisma client and without leaking the URL", () => {
    const sentinelUrl = "mysql://eval_user:SENTINEL_EVAL_URL_7f3a@localhost:3306/eval";

    for (const invalidUrl of ["", "   ", "not-a-url", "postgres://", sentinelUrl]) {
      let caught: unknown;
      try {
        createEvaluationRepository(invalidUrl);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(RangeError);
      expect((caught as Error).message).toBe("Invalid evaluation database URL");
      expect((caught as Error).message).not.toContain("SENTINEL_EVAL_URL_7f3a");
    }

    expect(MockPrismaClient.instances).toHaveLength(0);
  });

  it("creates a Prisma client with datasourceUrl and returns a ChunkRepository handle with idempotent close", async () => {
    const handle = createEvaluationRepository(VALID_URL);

    expect(MockPrismaClient.instances).toHaveLength(1);
    const client = MockPrismaClient.instances[0];
    expect(client?.options).toEqual({ datasourceUrl: VALID_URL });
    expect(handle.repository).toBeInstanceOf(DocumentChunkRepository);
    expect(typeof handle.repository.searchByEmbedding).toBe("function");
    expect(typeof handle.repository.replaceCorpus).toBe("function");
    expect(client?.disconnectCalls).toBe(0);

    await handle.close();
    await handle.close();

    expect(client?.disconnectCalls).toBe(1);
  });
});
