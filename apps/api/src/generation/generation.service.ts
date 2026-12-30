import {
  generationResponseSchema,
  ticketSetSchema,
  type GenerationResponse,
  type GenerationSource,
  type Ticket,
} from "@brief-a-tickets/contracts";
import type { AppConfig } from "../config/index.js";
import { ApiHttpException } from "../http/api-http.exception.js";
import type { LlmProvider, LlmRequest } from "../llm/index.js";
import { ProviderError } from "../providers/provider-error.js";
import type { RetrievalService, RetrievedChunk } from "../retrieval/index.js";
import { verifyCitations } from "./citation-verifier.js";
import {
  buildGenerationPrompt,
  PROMPT_VERSION,
  type PromptIssue,
  type RepairContext,
} from "./prompt.js";

type GenerationValidationResult =
  | { readonly ok: true; readonly tickets: readonly Ticket[] }
  | { readonly ok: false; readonly issues: readonly PromptIssue[] };

type SchemaPathNode =
  | { readonly kind: "leaf" }
  | { readonly kind: "object"; readonly fields: Readonly<Record<string, SchemaPathNode>> }
  | { readonly kind: "array"; readonly item: SchemaPathNode };

const LEAF_PATH: SchemaPathNode = { kind: "leaf" };

const CITATION_PATH: SchemaPathNode = {
  kind: "object",
  fields: {
    chunkId: LEAF_PATH,
    quote: LEAF_PATH,
  },
};

const TICKET_PATH: SchemaPathNode = {
  kind: "object",
  fields: {
    title: LEAF_PATH,
    description: LEAF_PATH,
    acceptanceCriteria: { kind: "array", item: LEAF_PATH },
    edgeCases: { kind: "array", item: LEAF_PATH },
    priority: LEAF_PATH,
    suggestedSchema: LEAF_PATH,
    citations: { kind: "array", item: CITATION_PATH },
  },
};

const TICKET_SET_PATH: SchemaPathNode = {
  kind: "object",
  fields: {
    tickets: { kind: "array", item: TICKET_PATH },
  },
};

const SAFE_ZOD_ISSUE_CODES: ReadonlyMap<string, string> = new Map([
  ["invalid_type", "invalid_type"],
  ["too_small", "too_small"],
  ["too_big", "too_big"],
  ["invalid_value", "invalid_value"],
  ["unrecognized_keys", "unrecognized_keys"],
]);

const FALLBACK_ZOD_ISSUE_CODE = "invalid_schema";

export class GenerationService {
  constructor(
    private readonly config: AppConfig,
    private readonly llm: LlmProvider,
    private readonly retrieval: RetrievalService,
  ) {}

  async generate(brief: string): Promise<GenerationResponse> {
    if (this.config.flags.generationEnabled === false) {
      throw new ApiHttpException("GENERATION_DISABLED");
    }

    const chunks = await this.retrieveChunks(brief);
    if (chunks.length === 0) {
      throw new ApiHttpException("SERVICE_UNAVAILABLE");
    }

    const firstRaw = await this.callLlm({
      brief,
      chunks,
      maxOutputTokens: this.config.llm.maxOutputTokens,
    });
    const firstValidation = validateGenerationOutput(
      firstRaw,
      chunks,
      this.config.generation.maxTickets,
    );
    if (firstValidation.ok) {
      return this.buildResponse(firstValidation.tickets, chunks, 0);
    }

    const repairRaw = await this.callLlm({
      brief,
      chunks,
      maxOutputTokens: this.config.llm.maxOutputTokens,
      repair: { previousResponse: firstRaw, issues: firstValidation.issues },
    });
    const repairValidation = validateGenerationOutput(
      repairRaw,
      chunks,
      this.config.generation.maxTickets,
    );
    if (repairValidation.ok) {
      return this.buildResponse(repairValidation.tickets, chunks, 1);
    }

    throw new ApiHttpException("GENERATION_INVALID");
  }

  private async retrieveChunks(brief: string): Promise<readonly RetrievedChunk[]> {
    try {
      return await this.retrieval.retrieve(brief);
    } catch (error) {
      if (error instanceof ProviderError) {
        throw new ApiHttpException("PROVIDER_ERROR");
      }
      throw error;
    }
  }

  private async callLlm(input: {
    readonly brief: string;
    readonly chunks: readonly RetrievedChunk[];
    readonly maxOutputTokens: number;
    readonly repair?: RepairContext;
  }): Promise<string> {
    const request: LlmRequest = {
      messages: buildGenerationPrompt({
        brief: input.brief,
        chunks: input.chunks,
        maxTickets: this.config.generation.maxTickets,
        ...(input.repair === undefined ? {} : { repair: input.repair }),
      }),
      maxOutputTokens: input.maxOutputTokens,
      retrieval: { brief: input.brief, chunks: input.chunks },
    };

    try {
      const result = await this.llm.generate(request);
      return result.text;
    } catch (error) {
      if (error instanceof ProviderError) {
        throw new ApiHttpException("PROVIDER_ERROR");
      }
      throw error;
    }
  }

  private buildResponse(
    tickets: readonly Ticket[],
    chunks: readonly RetrievedChunk[],
    repairAttempts: 0 | 1,
  ): GenerationResponse {
    const chunksById = new Map(chunks.map((chunk) => [chunk.chunkId, chunk]));
    const sources: GenerationSource[] = [];
    const includedChunkIds = new Set<string>();

    for (const ticket of tickets) {
      for (const citation of ticket.citations) {
        if (includedChunkIds.has(citation.chunkId)) {
          continue;
        }
        const chunk = chunksById.get(citation.chunkId);
        if (chunk === undefined) {
          continue;
        }
        includedChunkIds.add(citation.chunkId);
        sources.push({
          chunkId: chunk.chunkId,
          source: chunk.source,
          heading: chunk.heading,
          content: chunk.content,
        });
      }
    }

    return generationResponseSchema.parse({
      tickets,
      sources,
      meta: {
        promptVersion: PROMPT_VERSION,
        model: this.config.llm.model,
        retrievedChunkCount: chunks.length,
        repairAttempts,
      },
    });
  }
}

function validateGenerationOutput(
  rawText: string,
  chunks: readonly RetrievedChunk[],
  maxTickets: number,
): GenerationValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, issues: [{ code: "invalid_json" }] };
  }

  const ticketSet = ticketSetSchema.safeParse(parsed);
  if (!ticketSet.success) {
    return {
      ok: false,
      issues: ticketSet.error.issues.map((issue) => ({
        code: safeZodIssueCode(issue.code),
        path: formatSafeIssuePath(issue.path),
      })),
    };
  }

  if (ticketSet.data.tickets.length > maxTickets) {
    return {
      ok: false,
      issues: [{ code: "max_tickets_exceeded", path: "$.tickets" }],
    };
  }

  const verification = verifyCitations(ticketSet.data.tickets, chunks);
  if (!verification.ok) {
    return {
      ok: false,
      issues: verification.issues.map((issue) => ({
        code: issue.code,
        path: `$.tickets[${issue.ticketIndex}].citations[${issue.citationIndex}]`,
      })),
    };
  }

  return { ok: true, tickets: ticketSet.data.tickets };
}

function safeZodIssueCode(code: string): string {
  return SAFE_ZOD_ISSUE_CODES.get(code) ?? FALLBACK_ZOD_ISSUE_CODE;
}

function formatSafeIssuePath(path: readonly PropertyKey[]): string {
  let node: SchemaPathNode = TICKET_SET_PATH;
  let formatted = "$";

  for (const segment of path) {
    if (node.kind === "object") {
      if (typeof segment !== "string") {
        break;
      }
      if (!Object.hasOwn(node.fields, segment)) {
        break;
      }
      const next = node.fields[segment];
      if (next === undefined) {
        break;
      }
      formatted += `.${segment}`;
      node = next;
      continue;
    }

    if (node.kind === "array") {
      if (typeof segment !== "number" || !Number.isSafeInteger(segment) || segment < 0) {
        break;
      }
      formatted += `[${segment}]`;
      node = node.item;
      continue;
    }

    break;
  }

  return formatted;
}
