import { chunkDocument, loadCorpus, type ChunkDraft } from "@brief-a-tickets/api/eval";
import type { AcceptableSource, LabelledBrief } from "../../src/datasets/index.js";

export const CHUNK_SIZES = [300, 500, 800] as const;
export const CANONICAL_FRAGMENT_MIN_CODE_POINTS = 12;

type SourceMatchKind = "heading" | "canonicalFragment";

interface SourceResolutionFact {
  readonly briefId: string;
  readonly decisionId: string;
  readonly source: string;
  readonly chunkSize: number;
  readonly matchKinds: readonly SourceMatchKind[];
}

export function normalizeText(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function deriveChunkOverlap(chunkSize: number): number {
  return Math.floor((chunkSize * 15) / 100);
}

export function canonicalFragmentLength(value: string): number {
  return Array.from(normalizeText(value)).length;
}

export async function verifyLabelledBriefSources(
  corpusDirectory: string,
  briefs: readonly LabelledBrief[],
): Promise<readonly SourceResolutionFact[]> {
  const documents = await loadCorpus(corpusDirectory);
  const chunksBySize = new Map<number, readonly ChunkDraft[]>();

  for (const chunkSize of CHUNK_SIZES) {
    const chunks: ChunkDraft[] = [];
    for (const document of documents) {
      chunks.push(
        ...chunkDocument(document, {
          chunkSize,
          chunkOverlap: deriveChunkOverlap(chunkSize),
        }),
      );
    }
    chunksBySize.set(chunkSize, chunks);
  }

  const facts: SourceResolutionFact[] = [];
  for (const brief of briefs) {
    for (const decision of brief.decisions) {
      for (const acceptable of decision.acceptableSources) {
        const matchKinds = declaredMatchKinds(acceptable);
        for (const chunkSize of CHUNK_SIZES) {
          const chunks = chunksBySize.get(chunkSize);
          if (chunks === undefined) {
            throw new Error(`Missing chunks for size ${chunkSize}`);
          }

          const normalizedSource = normalizeText(acceptable.source);
          const matched = chunks.filter(
            (chunk) =>
              normalizeText(chunk.source) === normalizedSource && chunkMatches(chunk, acceptable),
          );

          if (matched.length === 0) {
            throw new Error(
              [
                `Unresolved acceptable source for brief ${brief.id}`,
                `decision ${decision.id}`,
                `source ${acceptable.source}`,
                `chunkSize ${chunkSize}`,
                `criteria ${matchKinds.join("+")}`,
              ].join(" | "),
            );
          }

          facts.push({
            briefId: brief.id,
            decisionId: decision.id,
            source: acceptable.source,
            chunkSize,
            matchKinds,
          });
        }
      }
    }
  }

  return facts;
}

function declaredMatchKinds(acceptable: AcceptableSource): readonly SourceMatchKind[] {
  const kinds: SourceMatchKind[] = [];
  if (acceptable.heading !== undefined) {
    kinds.push("heading");
  }
  if (acceptable.canonicalFragment !== undefined) {
    if (
      canonicalFragmentLength(acceptable.canonicalFragment) < CANONICAL_FRAGMENT_MIN_CODE_POINTS
    ) {
      throw new Error(`Canonical fragment is shorter than 12 normalized code points`);
    }
    kinds.push("canonicalFragment");
  }
  if (kinds.length === 0) {
    throw new Error(`Acceptable source ${acceptable.source} needs heading or canonicalFragment`);
  }
  return kinds;
}

function chunkMatches(chunk: ChunkDraft, acceptable: AcceptableSource): boolean {
  if (
    acceptable.heading !== undefined &&
    normalizeText(chunk.heading) !== normalizeText(acceptable.heading)
  ) {
    return false;
  }
  if (
    acceptable.canonicalFragment !== undefined &&
    !normalizeText(chunk.content).includes(normalizeText(acceptable.canonicalFragment))
  ) {
    return false;
  }
  return true;
}
