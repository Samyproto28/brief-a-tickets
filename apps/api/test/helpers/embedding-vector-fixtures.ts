import { EMBEDDING_DIMENSION } from "../../src/embeddings/local-model-manifest.js";

export interface VectorFixture {
  readonly name: string;
  readonly vector: () => readonly number[];
}

function prefixVector(prefix: readonly number[]): readonly number[] {
  return [...prefix, ...Array.from({ length: EMBEDDING_DIMENSION - prefix.length }, () => 0)];
}

function filledVector(value: number): number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, () => value);
}

function pairVector(base: number, first: number): readonly number[] {
  const vector = filledVector(base);
  vector[0] = first;
  return vector;
}

const FMA_OVERFLOW_PREFIX = [
  3820561838597210000, 9007009588985201000, 8273411582642356000, 5911406618993492000,
  7667195846668059000, 5111196349949280000, 3919536301916815400, 6394715646680105000,
].map((value) => Math.fround(value));

export const BOUNDARY_INVALID_VECTOR_FIXTURES: readonly VectorFixture[] = [
  {
    name: "midpoint-3x",
    vector: () => prefixVector([10650233015231316000, 10650233015231316000, 10650233015231316000]),
  },
  {
    name: "midpoint-192x",
    vector: () => prefixVector(Array.from({ length: 192 }, () => 1331280363854495500)),
  },
  {
    name: "mixed-signs-boundary",
    vector: () => prefixVector([10650233015231316000, 7.5e18, -7.5e18, 10693685714761023000]),
  },
  {
    name: "pair-a",
    vector: () => pairVector(941354507982340100, 943077236544634900),
  },
  {
    name: "pair-b",
    vector: () => pairVector(941354645421293600, 943076686788821000),
  },
  {
    name: "fma-overflow-8",
    vector: () => prefixVector(FMA_OVERFLOW_PREFIX),
  },
];
