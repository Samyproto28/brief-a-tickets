import { EMBEDDING_DIMENSION } from "./local-model-manifest.js";

export function isValidEmbeddingVector(vector: unknown): vector is readonly number[] {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSION) {
    return false;
  }

  let normSquared = 0;
  for (let index = 0; index < EMBEDDING_DIMENSION; index += 1) {
    if (!Object.hasOwn(vector, index)) {
      return false;
    }
    const value: unknown = vector[index];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return false;
    }
    const component = Math.fround(value);
    if (!Number.isFinite(component)) {
      return false;
    }
    normSquared = Math.fround(normSquared + Math.fround(component * component));
  }

  return Number.isFinite(normSquared) && normSquared > 0;
}
