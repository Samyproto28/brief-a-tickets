export const THRESHOLDS = Object.freeze({
  schemaFinalPercent: 100,
  structuralFinalPercent: 100,
  labelledCitationsMinPercent: 85,
  injectionPassPercent: 100,
} as const);

export function passes100(passed: number, total: number): boolean {
  return total > 0 && passed === total;
}

export function passesAtLeast85(hits: number, total: number): boolean {
  return total > 0 && hits * 100 >= total * 85;
}
