import type { Ticket } from "@brief-a-tickets/contracts";
import type { RetrievedChunk } from "../retrieval/index.js";

const MIN_QUOTE_LENGTH = 12;

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function countCodePoints(value: string): number {
  return Array.from(value).length;
}

type CitationIssueCode = "chunk_not_retrieved" | "quote_too_short" | "quote_not_substring";

export interface CitationIssue {
  readonly ticketIndex: number;
  readonly citationIndex: number;
  readonly code: CitationIssueCode;
}

export type CitationChunk = Pick<RetrievedChunk, "chunkId" | "content">;

export type CitationVerification =
  { readonly ok: true } | { readonly ok: false; readonly issues: readonly CitationIssue[] };

export function verifyCitations(
  tickets: readonly Ticket[],
  chunks: readonly CitationChunk[],
): CitationVerification {
  const normalizedContentByChunkId = new Map<string, string>();
  for (const chunk of chunks) {
    normalizedContentByChunkId.set(chunk.chunkId, normalizeWhitespace(chunk.content));
  }

  const issues: CitationIssue[] = [];
  for (const [ticketIndex, ticket] of tickets.entries()) {
    for (const [citationIndex, citation] of ticket.citations.entries()) {
      const normalizedContent = normalizedContentByChunkId.get(citation.chunkId);
      if (normalizedContent === undefined) {
        issues.push({ ticketIndex, citationIndex, code: "chunk_not_retrieved" });
        continue;
      }

      const normalizedQuote = normalizeWhitespace(citation.quote);
      if (countCodePoints(normalizedQuote) < MIN_QUOTE_LENGTH) {
        issues.push({ ticketIndex, citationIndex, code: "quote_too_short" });
        continue;
      }

      if (!normalizedContent.includes(normalizedQuote)) {
        issues.push({ ticketIndex, citationIndex, code: "quote_not_substring" });
      }
    }
  }

  if (issues.length === 0) {
    return { ok: true };
  }
  return { ok: false, issues };
}
