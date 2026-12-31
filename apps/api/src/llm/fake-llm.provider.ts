import { ProviderError } from "../providers/provider-error.js";
import type { RetrievedChunk } from "../retrieval/index.js";
import type { LlmProvider, LlmRequest, LlmResult } from "./llm.provider.js";

export interface FakeLlmRespondContext {
  readonly callIndex: number;
}

export interface FakeLlmProviderOptions {
  readonly respond?: (
    request: LlmRequest,
    context: FakeLlmRespondContext,
  ) => string | LlmResult | Promise<string | LlmResult>;
  readonly maxTickets?: number;
}

const PREFERRED_QUOTE_LENGTH = 12;
const MAX_QUOTE_LENGTH = 80;
const DEFAULT_MAX_TICKETS = 8;

export class FakeLlmProvider implements LlmProvider {
  private readonly respond: FakeLlmProviderOptions["respond"];
  private readonly maxTickets: number;
  private callCount = 0;

  constructor(options: FakeLlmProviderOptions = {}) {
    this.respond = options.respond;
    this.maxTickets = options.maxTickets ?? DEFAULT_MAX_TICKETS;
  }

  async generate(request: LlmRequest): Promise<LlmResult> {
    this.callCount += 1;
    if (this.respond !== undefined) {
      const response = await this.respond(request, { callIndex: this.callCount });
      return typeof response === "string" ? { text: response } : response;
    }

    return { text: buildDefaultResponse(request, this.maxTickets) };
  }
}

function buildDefaultResponse(request: LlmRequest, maxTickets: number): string {
  const usableChunks = request.retrieval.chunks.filter((chunk) => isUsableChunk(chunk));
  const preferredChunks = usableChunks.filter((chunk) => hasPreferredQuoteLength(chunk));
  const selectedChunks = (preferredChunks.length > 0 ? preferredChunks : usableChunks).slice(
    0,
    maxTickets,
  );

  if (selectedChunks.length === 0) {
    throw new ProviderError("invalid_response");
  }

  const tickets = selectedChunks.map((chunk, index) => buildTicket(chunk, index));
  return JSON.stringify({ tickets });
}

function isUsableChunk(chunk: RetrievedChunk): boolean {
  return chunk.chunkId.trim().length > 0 && normalizeWhitespace(chunk.content).length > 0;
}

function countCodePoints(value: string): number {
  return Array.from(value).length;
}

function hasPreferredQuoteLength(chunk: RetrievedChunk): boolean {
  return countCodePoints(normalizeWhitespace(chunk.content)) >= PREFERRED_QUOTE_LENGTH;
}

function buildTicket(chunk: RetrievedChunk, index: number): Record<string, unknown> {
  const label =
    normalizeWhitespace(chunk.heading) || normalizeWhitespace(chunk.source) || `chunk ${index + 1}`;
  const quote = Array.from(normalizeWhitespace(chunk.content))
    .slice(0, MAX_QUOTE_LENGTH)
    .join("")
    .trimEnd();

  return {
    title: `Implementar ${label}`,
    description: `Implementar el cambio documentado en ${label} con trazabilidad a la fuente citada.`,
    acceptanceCriteria: [
      `El comportamiento cumple lo descrito en ${label}.`,
      "Las pruebas cubren el camino feliz y los casos de borde.",
    ],
    edgeCases: ["Entradas incompletas o inválidas deben manejarse sin romper el flujo."],
    priority: "medium",
    suggestedSchema:
      "Agregar validación de entrada, pruebas de regresión y manejo explícito de errores.",
    citations: [{ chunkId: chunk.chunkId, quote }],
  };
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
