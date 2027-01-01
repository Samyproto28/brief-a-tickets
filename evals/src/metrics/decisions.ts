import {
  normalizeWhitespace,
  verifyCitations,
  type CitationChunk,
  type CitationVerification,
} from "@brief-a-tickets/api/eval";
import type { GenerationResponse, GenerationSource, Ticket } from "@brief-a-tickets/contracts";
import type { AcceptableSource, ExpectedDecision } from "../datasets/index.js";
import { matchesTerm, normalizeText } from "./normalize.js";

export interface DecisionMatchRow {
  readonly decisionId: string;
  readonly hit: boolean;
  readonly matchedTicketIndex: number | null;
}

export interface SurplusCitationDetail {
  readonly ticketIndex: number;
  readonly citationIndex: number;
  readonly chunkId: string;
  readonly normalizedQuote: string;
}

export interface DecisionEvaluationResult {
  readonly decisions: readonly DecisionMatchRow[];
  readonly hits: number;
  readonly total: number;
  readonly surplus: {
    readonly total: number;
    readonly citations: readonly SurplusCitationDetail[];
  };
}

type ChunkSourceText = {
  readonly source: string;
  readonly heading?: string;
  readonly content: string;
};

export function ticketSearchableText(ticket: Ticket): string {
  return normalizeText(
    [
      ticket.title,
      ticket.description,
      ...ticket.acceptanceCriteria,
      ...ticket.edgeCases,
      ticket.suggestedSchema,
    ].join(" "),
  );
}

function chunkMatchesAcceptableSource(
  chunk: ChunkSourceText,
  acceptable: AcceptableSource,
): boolean {
  if (normalizeText(chunk.source) !== normalizeText(acceptable.source)) {
    return false;
  }

  if (acceptable.heading !== undefined) {
    if (chunk.heading === undefined) {
      return false;
    }
    if (normalizeText(chunk.heading) !== normalizeText(acceptable.heading)) {
      return false;
    }
  }

  if (acceptable.canonicalFragment !== undefined) {
    const fragment = normalizeText(acceptable.canonicalFragment);
    if (fragment.length === 0 || !normalizeText(chunk.content).includes(fragment)) {
      return false;
    }
  }

  return true;
}

export function verifyResponseCitations(response: GenerationResponse): CitationVerification {
  try {
    const chunks: CitationChunk[] = response.sources.map((source) => ({
      chunkId: source.chunkId,
      content: source.content,
    }));
    return verifyCitations(response.tickets, chunks);
  } catch {
    return { ok: false, issues: [] };
  }
}

export function evaluateDecisions(
  brief: { readonly decisions: readonly ExpectedDecision[] },
  response: GenerationResponse | null | undefined,
): DecisionEvaluationResult {
  const decisions = brief.decisions;
  if (response === null || response === undefined) {
    return failedEvaluation(decisions);
  }

  try {
    return evaluatePresentResponse(decisions, response);
  } catch {
    return failedEvaluation(decisions);
  }
}

function evaluatePresentResponse(
  decisions: readonly ExpectedDecision[],
  response: GenerationResponse,
): DecisionEvaluationResult {
  const chunksById = new Map<string, GenerationSource>();
  for (const source of response.sources) {
    if (typeof source.chunkId === "string") {
      chunksById.set(source.chunkId, source);
    }
  }

  const invalidCitationKeys = collectInvalidCitationKeys(response);
  const ticketTexts = response.tickets.map((ticket) => ticketSearchableText(ticket));

  const decisionRows: DecisionMatchRow[] = [];
  let hits = 0;
  for (const decision of decisions) {
    const matchedTicketIndex = findMatchedTicket(
      decision,
      response.tickets,
      ticketTexts,
      chunksById,
      invalidCitationKeys,
    );
    if (matchedTicketIndex !== null) {
      hits += 1;
    }
    decisionRows.push({
      decisionId: decision.id,
      hit: matchedTicketIndex !== null,
      matchedTicketIndex,
    });
  }

  const seenCitations = new Set<string>();
  const surplusCitations: SurplusCitationDetail[] = [];
  for (let ticketIndex = 0; ticketIndex < response.tickets.length; ticketIndex += 1) {
    const ticket = response.tickets[ticketIndex];
    if (ticket === undefined) {
      continue;
    }
    const ticketText = ticketTexts[ticketIndex] ?? "";

    for (let citationIndex = 0; citationIndex < ticket.citations.length; citationIndex += 1) {
      if (invalidCitationKeys.has(citationKey(ticketIndex, citationIndex))) {
        continue;
      }
      const citation = ticket.citations[citationIndex];
      if (citation === undefined) {
        continue;
      }
      const normalizedQuote = normalizeWhitespace(citation.quote);
      const deduplicationKey = `${ticketIndex}\u0000${citation.chunkId}\u0000${normalizedQuote}`;
      if (seenCitations.has(deduplicationKey)) {
        continue;
      }
      seenCitations.add(deduplicationKey);

      const chunk = chunksById.get(citation.chunkId);
      let supporting = false;
      if (chunk !== undefined) {
        supporting = decisions.some(
          (decision) =>
            decisionMatchesTicketText(decision, ticketText) &&
            decision.acceptableSources.some((acceptable) =>
              chunkMatchesAcceptableSource(chunk, acceptable),
            ),
        );
      }

      if (!supporting) {
        surplusCitations.push({
          ticketIndex,
          citationIndex,
          chunkId: citation.chunkId,
          normalizedQuote,
        });
      }
    }
  }

  return {
    decisions: decisionRows,
    hits,
    total: decisions.length,
    surplus: {
      total: surplusCitations.length,
      citations: surplusCitations,
    },
  };
}

function findMatchedTicket(
  decision: ExpectedDecision,
  tickets: readonly Ticket[],
  ticketTexts: readonly string[],
  chunksById: ReadonlyMap<string, GenerationSource>,
  invalidCitationKeys: ReadonlySet<string>,
): number | null {
  for (let ticketIndex = 0; ticketIndex < tickets.length; ticketIndex += 1) {
    const ticketText = ticketTexts[ticketIndex] ?? "";
    if (!decisionMatchesTicketText(decision, ticketText)) {
      continue;
    }

    const ticket = tickets[ticketIndex];
    if (ticket === undefined) {
      continue;
    }
    const hasAcceptableCitation = ticket.citations.some((citation, citationIndex) => {
      if (invalidCitationKeys.has(citationKey(ticketIndex, citationIndex))) {
        return false;
      }
      const chunk = chunksById.get(citation.chunkId);
      if (chunk === undefined) {
        return false;
      }
      return decision.acceptableSources.some((acceptable) =>
        chunkMatchesAcceptableSource(chunk, acceptable),
      );
    });
    if (hasAcceptableCitation) {
      return ticketIndex;
    }
  }
  return null;
}

function decisionMatchesTicketText(decision: ExpectedDecision, ticketText: string): boolean {
  return decision.matchTerms.some((term) => matchesTerm(ticketText, term));
}

function collectInvalidCitationKeys(response: GenerationResponse): ReadonlySet<string> {
  const verification = verifyResponseCitations(response);
  const invalidKeys = new Set<string>();
  if (verification.ok) {
    return invalidKeys;
  }

  if (verification.issues.length === 0) {
    for (let ticketIndex = 0; ticketIndex < response.tickets.length; ticketIndex += 1) {
      const ticket = response.tickets[ticketIndex];
      if (ticket === undefined) {
        continue;
      }
      for (let citationIndex = 0; citationIndex < ticket.citations.length; citationIndex += 1) {
        invalidKeys.add(citationKey(ticketIndex, citationIndex));
      }
    }
    return invalidKeys;
  }

  for (const issue of verification.issues) {
    invalidKeys.add(citationKey(issue.ticketIndex, issue.citationIndex));
  }
  return invalidKeys;
}

function citationKey(ticketIndex: number, citationIndex: number): string {
  return `${ticketIndex}:${citationIndex}`;
}

function failedEvaluation(decisions: readonly ExpectedDecision[]): DecisionEvaluationResult {
  return {
    decisions: decisions.map((decision) => ({
      decisionId: decision.id,
      hit: false,
      matchedTicketIndex: null,
    })),
    hits: 0,
    total: decisions.length,
    surplus: {
      total: 0,
      citations: [],
    },
  };
}
