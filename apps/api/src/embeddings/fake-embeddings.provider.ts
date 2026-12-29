import { createHash } from "node:crypto";
import type { EmbeddingsProvider } from "./embeddings.provider.js";
import { EMBEDDING_DIMENSION } from "./local-model-manifest.js";

const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;
const HASH_WORDS_USED = 4;

export class FakeEmbeddingsProvider implements EmbeddingsProvider {
  async embedQuery(text: string): Promise<readonly number[]> {
    return vectorize(text);
  }

  async embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
    return texts.map((text) => vectorize(text));
  }
}

function vectorize(text: string): readonly number[] {
  const tokens = text.normalize("NFKC").toLowerCase().match(TOKEN_PATTERN) ?? [];
  const vector = new Array<number>(EMBEDDING_DIMENSION).fill(0);

  if (tokens.length === 0) {
    vector[fallbackDimension(text)] = 1;
  } else {
    for (const token of tokens) {
      const digest = createHash("sha256").update(token).digest();
      for (let wordIndex = 0; wordIndex < HASH_WORDS_USED; wordIndex += 1) {
        const dimension = digest.readUInt32BE(wordIndex * 4) % EMBEDDING_DIMENSION;
        const sign = (digest.readUInt8(16 + wordIndex) & 1) === 0 ? 1 : -1;
        const magnitude = 1 + digest.readUInt8(20 + wordIndex) / 255;
        vector[dimension] = (vector[dimension] ?? 0) + sign * magnitude;
      }
    }
  }

  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (norm === 0) {
    vector.fill(0);
    vector[fallbackDimension(text)] = 1;
    return vector;
  }
  return vector.map((value) => value / norm);
}

function fallbackDimension(text: string): number {
  const digest = createHash("sha256").update("fallback\0").update(text).digest();
  return digest.readUInt32BE(0) % EMBEDDING_DIMENSION;
}
