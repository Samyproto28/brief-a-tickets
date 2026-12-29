import { describe, expect, it } from "vitest";
import {
  apiErrorCodeSchema,
  apiErrorSchema,
  citationSchema,
  generationMetaSchema,
  generationRequestSchema,
  generationResponseSchema,
  generationSourceSchema,
  ingestSummarySchema,
  prioritySchema,
  ticketSchema,
  ticketSetSchema,
  type Citation,
  type GenerationMeta,
  type GenerationRequest,
  type GenerationResponse,
  type GenerationSource,
  type IngestSummary,
  type Priority,
  type Ticket,
  type TicketSet,
} from "@brief-a-tickets/contracts";

const validCitation: Citation = {
  chunkId: "chunk-1",
  quote: "Texto textual del chunk",
};

const validTicket: Ticket = {
  title: "Implementar liquidación de regalías",
  description: "Como operador quiero calcular regalías por lanzamiento.",
  acceptanceCriteria: ["Calcula el total por lanzamiento"],
  edgeCases: ["Lanzamiento sin ventas"],
  priority: "high",
  suggestedSchema: "model RoyaltyStatement { id String @id }",
  citations: [validCitation],
};

const validTicketSet: TicketSet = {
  tickets: [validTicket],
};

const validSource: GenerationSource = {
  chunkId: "chunk-1",
  source: "reglas-de-negocio.md",
  heading: "Regalías",
  content: "Texto textual del chunk con la regla de negocio.",
};

const validMeta: GenerationMeta = {
  promptVersion: "nucleo-rag-v1",
  model: "google/gemma-4-26b-a4b-it:free",
  retrievedChunkCount: 5,
  repairAttempts: 0,
};

const validResponse: GenerationResponse = {
  tickets: [validTicket],
  sources: [validSource],
  meta: validMeta,
};

const validRequest: GenerationRequest = {
  brief: "Necesito calcular liquidaciones de regalías musicales",
};

const validSummary: IngestSummary = {
  documents: 4,
  chunks: 17,
};

const validPriority: Priority = "medium";

function tickets(count: number): Ticket[] {
  return Array.from({ length: count }, () => validTicket);
}

describe("generationRequestSchema", () => {
  it("accepts Brief lengths 20 through 4000 after trimming", () => {
    const briefOfLength = (length: number): string => "a".repeat(length);

    for (const length of [20, 4000]) {
      const parsed = generationRequestSchema.parse({ brief: briefOfLength(length) });
      expect(parsed.brief).toBe(briefOfLength(length));
    }

    for (const length of [19, 4001]) {
      expect(generationRequestSchema.safeParse({ brief: briefOfLength(length) }).success).toBe(
        false,
      );
    }

    expect(generationRequestSchema.parse({ brief: `   ${briefOfLength(20)}   ` }).brief).toBe(
      briefOfLength(20),
    );
    expect(generationRequestSchema.safeParse({ brief: `   ${briefOfLength(19)}   ` }).success).toBe(
      false,
    );
    expect(generationRequestSchema.safeParse({ brief: " ".repeat(30) }).success).toBe(false);
  });

  it("rejects extra fields, missing briefs and coerced types", () => {
    expect(
      generationRequestSchema.safeParse({ ...validRequest, extra: "not-allowed" }).success,
    ).toBe(false);
    expect(generationRequestSchema.safeParse({}).success).toBe(false);

    for (const brief of [123, null, true, ["brief"], { text: validRequest.brief }]) {
      expect(generationRequestSchema.safeParse({ brief }).success).toBe(false);
    }
  });
});

describe("ticketSetSchema and ticketSchema", () => {
  it("accepts 1 and 8 Tickets and rejects 0 and 9", () => {
    expect(ticketSetSchema.parse(validTicketSet)).toEqual(validTicketSet);
    const one = ticketSetSchema.parse({ tickets: tickets(1) });
    expect(one.tickets).toHaveLength(1);
    const eight = ticketSetSchema.parse({ tickets: tickets(8) });
    expect(eight.tickets).toHaveLength(8);

    expect(ticketSetSchema.safeParse({ tickets: tickets(0) }).success).toBe(false);
    expect(ticketSetSchema.safeParse({ tickets: tickets(9) }).success).toBe(false);
  });

  it("accepts only low, medium and high priorities", () => {
    expect(prioritySchema.options).toEqual(["low", "medium", "high"]);
    for (const priority of ["low", "medium", "high"] as const) {
      expect(ticketSchema.safeParse({ ...validTicket, priority }).success).toBe(true);
    }
    expect(prioritySchema.parse(validPriority)).toBe("medium");

    for (const priority of ["urgent", "HIGH", "", null, 1]) {
      expect(ticketSchema.safeParse({ ...validTicket, priority }).success).toBe(false);
      expect(prioritySchema.safeParse(priority).success).toBe(false);
    }
  });

  it("rejects empty citations and validates citation fields strictly", () => {
    expect(ticketSchema.safeParse({ ...validTicket, citations: [] }).success).toBe(false);
    expect(ticketSchema.safeParse({ ...validTicket, citations: [{}] }).success).toBe(false);

    expect(citationSchema.parse(validCitation)).toEqual(validCitation);
    expect(citationSchema.safeParse({ chunkId: "", quote: validCitation.quote }).success).toBe(
      false,
    );
    expect(citationSchema.safeParse({ chunkId: validCitation.chunkId, quote: "" }).success).toBe(
      false,
    );
    expect(citationSchema.safeParse({ ...validCitation, extra: "not-allowed" }).success).toBe(
      false,
    );
    expect(citationSchema.safeParse({ chunkId: 1, quote: validCitation.quote }).success).toBe(
      false,
    );
    expect(
      ticketSchema.safeParse({
        ...validTicket,
        citations: [{ ...validCitation, extra: "not-allowed" }],
      }).success,
    ).toBe(false);
  });

  it("rejects empty acceptance criteria, edge cases and required strings", () => {
    const invalidTickets: Record<string, unknown>[] = [
      { ...validTicket, acceptanceCriteria: [] },
      { ...validTicket, acceptanceCriteria: [""] },
      { ...validTicket, acceptanceCriteria: ["ok", ""] },
      { ...validTicket, acceptanceCriteria: "not-an-array" },
      { ...validTicket, edgeCases: [] },
      { ...validTicket, edgeCases: [""] },
      { ...validTicket, edgeCases: ["ok", ""] },
      { ...validTicket, edgeCases: "not-an-array" },
      { ...validTicket, title: "" },
      { ...validTicket, description: "" },
      { ...validTicket, suggestedSchema: "" },
      { ...validTicket, title: 123 },
      { ...validTicket, citations: "not-an-array" },
      { ...validTicket, extra: "not-allowed" },
    ];

    for (const invalidTicket of invalidTickets) {
      expect(ticketSchema.safeParse(invalidTicket).success).toBe(false);
    }

    expect(ticketSetSchema.safeParse({ ...validTicketSet, extra: "not-allowed" }).success).toBe(
      false,
    );
    expect(ticketSetSchema.safeParse({ tickets: "not-an-array" }).success).toBe(false);
  });
});

describe("generationResponseSchema", () => {
  it("accepts a strict GenerationResponse with bounded Tickets", () => {
    expect(generationResponseSchema.parse(validResponse)).toEqual(validResponse);
    expect(generationResponseSchema.parse({ ...validResponse, sources: [] }).sources).toEqual([]);

    expect(
      generationResponseSchema.safeParse({ ...validResponse, tickets: tickets(0) }).success,
    ).toBe(false);
    expect(
      generationResponseSchema.safeParse({ ...validResponse, tickets: tickets(1) }).success,
    ).toBe(true);
    expect(
      generationResponseSchema.safeParse({ ...validResponse, tickets: tickets(8) }).success,
    ).toBe(true);
    expect(
      generationResponseSchema.safeParse({ ...validResponse, tickets: tickets(9) }).success,
    ).toBe(false);
  });

  it("rejects extra fields at every response object level", () => {
    const invalidResponses: Record<string, unknown>[] = [
      { ...validResponse, brief: validRequest.brief },
      { ...validResponse, extra: "not-allowed" },
      { ...validResponse, tickets: [{ ...validTicket, extra: "not-allowed" }] },
      { ...validResponse, sources: [{ ...validSource, score: 0.9 }] },
      { ...validResponse, meta: { ...validMeta, brief: validRequest.brief } },
      { ...validResponse, meta: { ...validMeta, extra: "not-allowed" } },
    ];

    for (const invalidResponse of invalidResponses) {
      expect(generationResponseSchema.safeParse(invalidResponse).success).toBe(false);
    }

    expect(generationRequestSchema.safeParse(validRequest).success).toBe(true);
  });

  it("validates source fields strictly and without coercion", () => {
    expect(generationSourceSchema.parse(validSource)).toEqual(validSource);

    const invalidSources: Record<string, unknown>[] = [
      { ...validSource, chunkId: "" },
      { ...validSource, source: "" },
      { ...validSource, heading: "" },
      { ...validSource, content: "" },
      { ...validSource, chunkId: 1 },
      { ...validSource, extra: "not-allowed" },
    ];

    for (const invalidSource of invalidSources) {
      expect(generationSourceSchema.safeParse(invalidSource).success).toBe(false);
    }
  });

  it("validates meta bounds and rejects missing fields or coerced types", () => {
    expect(generationMetaSchema.parse(validMeta)).toEqual(validMeta);
    expect(
      generationMetaSchema.parse({
        ...validMeta,
        retrievedChunkCount: 0,
        repairAttempts: 1,
      }),
    ).toEqual({ ...validMeta, retrievedChunkCount: 0, repairAttempts: 1 });

    const invalidMetas: Record<string, unknown>[] = [
      { ...validMeta, promptVersion: "" },
      { ...validMeta, model: "" },
      { ...validMeta, retrievedChunkCount: -1 },
      { ...validMeta, retrievedChunkCount: 1.5 },
      { ...validMeta, retrievedChunkCount: "5" },
      { ...validMeta, repairAttempts: -1 },
      { ...validMeta, repairAttempts: 2 },
      { ...validMeta, repairAttempts: 0.5 },
      { ...validMeta, repairAttempts: "0" },
      { ...validMeta, extra: "not-allowed" },
      { promptVersion: validMeta.promptVersion, model: validMeta.model },
    ];

    for (const invalidMeta of invalidMetas) {
      expect(generationMetaSchema.safeParse(invalidMeta).success).toBe(false);
    }
  });
});

describe("ingestSummarySchema", () => {
  it("accepts non-negative integer counts and rejects invalid strict shapes", () => {
    expect(ingestSummarySchema.parse(validSummary)).toEqual(validSummary);
    expect(ingestSummarySchema.parse({ documents: 0, chunks: 0 })).toEqual({
      documents: 0,
      chunks: 0,
    });

    const invalidSummaries: Record<string, unknown>[] = [
      { documents: -1, chunks: 1 },
      { documents: 1, chunks: -1 },
      { documents: 1.5, chunks: 1 },
      { documents: 1, chunks: 1.5 },
      { documents: "1", chunks: 1 },
      { documents: 1, chunks: "1" },
      { documents: 1 },
      { chunks: 1 },
      { ...validSummary, extra: "not-allowed" },
      {},
    ];

    for (const invalidSummary of invalidSummaries) {
      expect(ingestSummarySchema.safeParse(invalidSummary).success).toBe(false);
    }
  });
});

describe("error contracts", () => {
  const ALL_ERROR_CODES = [
    "BAD_REQUEST",
    "UNAUTHORIZED",
    "NOT_FOUND",
    "PAYLOAD_TOO_LARGE",
    "RATE_LIMITED",
    "PROVIDER_ERROR",
    "GENERATION_INVALID",
    "SERVICE_UNAVAILABLE",
    "GENERATION_DISABLED",
    "INTERNAL_ERROR",
  ] as const;

  it("exposes exactly the old and new error codes", () => {
    expect(apiErrorCodeSchema.options).toEqual([...ALL_ERROR_CODES]);
    for (const code of ALL_ERROR_CODES) {
      expect(apiErrorCodeSchema.parse(code)).toBe(code);
    }
    for (const code of ["UNKNOWN", "bad_request", "", 400]) {
      expect(apiErrorCodeSchema.safeParse(code).success).toBe(false);
    }
  });

  it("keeps the strict {error:{code,message}} envelope", () => {
    const validError = {
      error: { code: "GENERATION_DISABLED", message: "Generation disabled" },
    };
    expect(apiErrorSchema.parse(validError)).toEqual(validError);

    const invalidErrors: unknown[] = [
      {},
      { error: {} },
      { error: { code: "BAD_REQUEST" } },
      { error: { message: "Bad request" } },
      { error: { code: "UNKNOWN", message: "Bad request" } },
      { error: { code: "BAD_REQUEST", message: 400 } },
      { error: { code: "BAD_REQUEST", message: "Bad request", details: "leak" } },
      { error: { code: "BAD_REQUEST", message: "Bad request" }, details: "leak" },
      { error: "BAD_REQUEST" },
      { code: "BAD_REQUEST", message: "Bad request" },
    ];

    for (const invalidError of invalidErrors) {
      expect(apiErrorSchema.safeParse(invalidError).success).toBe(false);
    }
  });
});
