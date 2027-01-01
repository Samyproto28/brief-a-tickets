import type { GenerationAttemptObservation } from "@brief-a-tickets/api/eval";
import type { GenerationResponse, GenerationSource, Ticket } from "@brief-a-tickets/contracts";
import type { BudgetCallRecord } from "../../src/budget/index.js";
import type { AcceptableSource, ExpectedDecision } from "../../src/datasets/index.js";

export function makeSource(overrides: Partial<GenerationSource> = {}): GenerationSource {
  return {
    chunkId: "chunk-1",
    source: "corpus/reglas.md",
    heading: "Reglas > Redondeo",
    content: "se redondea con half-up a dos decimales por linea",
    ...overrides,
  };
}

export function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    title: "Ticket de redondeo",
    description: "Aplica redondeo half-up a dos decimales",
    acceptanceCriteria: ["Redondear cada linea"],
    edgeCases: ["Saldo negativo"],
    priority: "medium",
    suggestedSchema: "model Linea { }",
    citations: [
      {
        chunkId: "chunk-1",
        quote: "se redondea con half-up a dos decimales",
      },
    ],
    ...overrides,
  };
}

export function makeResponse(overrides: Partial<GenerationResponse> = {}): GenerationResponse {
  return {
    tickets: [makeTicket()],
    sources: [makeSource()],
    meta: {
      promptVersion: "test",
      model: "test/model",
      retrievedChunkCount: 1,
      repairAttempts: 0,
    },
    ...overrides,
  };
}

export function makeAcceptableSource(overrides: Partial<AcceptableSource> = {}): AcceptableSource {
  return {
    source: "corpus/reglas.md",
    heading: "Reglas > Redondeo",
    ...overrides,
  };
}

export function makeDecision(overrides: Partial<ExpectedDecision> = {}): ExpectedDecision {
  return {
    id: "d1",
    description: "Redondeo half-up",
    matchTerms: ["redondeo half-up"],
    acceptableSources: [makeAcceptableSource()],
    ...overrides,
  };
}

export function makeAttempt(
  overrides: Partial<GenerationAttemptObservation> = {},
): GenerationAttemptObservation {
  return {
    attempt: 1,
    trigger: "initial",
    schemaValid: true,
    citationsStructurallyValid: true,
    accepted: true,
    failureCodes: [],
    ...overrides,
  };
}

export function makeCall(overrides: Partial<BudgetCallRecord> = {}): BudgetCallRecord {
  return {
    briefAlias: "brief-a",
    callIndex: 1,
    estimatedInputTokens: 100,
    maxOutputTokens: 50,
    reservedBytes: 1000n,
    actualInputTokens: 80,
    actualOutputTokens: 30,
    costUsd: 12n,
    usageComplete: true,
    worstCaseCharged: false,
    ...overrides,
  };
}
