import { EMBEDDING_DIMENSION } from "./local-model-manifest.js";

// Conservative bounds on the double-precision norm squared of the float32
// components. The lower bound keeps pgvector's float32/FMA accumulation of
// squared components normal-positive and far above FLT_MIN (~1.18e-38), so
// cosine never divides by zero or a subnormal. The upper bound caps every
// accepted vector's norm at 1e9, so any accepted pair's norms, dot product (by
// Cauchy-Schwarz) and component products stay at most 384 * 1e18, far below
// FLT_MAX (~3.4e38): pgvector 0.8.1 8-lane FMA/scalar arithmetic cannot
// overflow or produce NaN/null cosine. Normal unit, Granite, fake and dense
// vectors stay well inside these bounds.
const MIN_NORM_SQUARED = 1e-12;
const MAX_NORM_SQUARED = 1e18;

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
    normSquared += component * component;
  }

  return (
    Number.isFinite(normSquared) &&
    normSquared >= MIN_NORM_SQUARED &&
    normSquared <= MAX_NORM_SQUARED
  );
}
