export interface WilsonInterval {
  readonly low: number;
  readonly high: number;
}

const WILSON_Z_95 = 1.959963984540054;

function validateCount(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer`);
  }
}

export function wilsonInterval95(hits: number, total: number): WilsonInterval {
  validateCount(total, "total");
  validateCount(hits, "hits");
  if (hits > total) {
    throw new RangeError("hits cannot exceed total");
  }
  if (total === 0) {
    return { low: 0, high: 1 };
  }

  const z = WILSON_Z_95;
  const proportion = hits / total;
  const zSquared = z * z;
  const denominator = 1 + zSquared / total;
  const center = (proportion + zSquared / (2 * total)) / denominator;
  const halfWidth =
    (z * Math.sqrt((proportion * (1 - proportion) + zSquared / (4 * total)) / total)) / denominator;

  const low = hits === 0 ? 0 : Math.min(1, Math.max(0, center - halfWidth));
  const high = hits === total ? 1 : Math.min(1, Math.max(0, center + halfWidth));
  return { low, high };
}

export function percentileNearestRank(
  values: readonly number[],
  percentile: number,
): number | null {
  if (
    typeof percentile !== "number" ||
    !Number.isFinite(percentile) ||
    percentile < 0 ||
    percentile > 100
  ) {
    throw new RangeError("percentile must be a finite number between 0 and 100");
  }

  const sorted = [...values];
  for (const value of sorted) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new RangeError("percentile values must be finite numbers");
    }
  }
  if (sorted.length === 0) {
    return null;
  }

  sorted.sort((left, right) => left - right);
  const rawRank = Math.ceil((percentile * sorted.length) / 100);
  const rank = Math.min(sorted.length, Math.max(1, rawRank));
  const result = sorted[rank - 1];
  if (result === undefined) {
    throw new RangeError("percentile rank is out of range");
  }
  return result;
}

export function roundPercentage(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError("percentage must be finite");
  }
  return Math.round(value * 100) / 100;
}

export function percentageOf(hits: number, total: number): number {
  validateCount(total, "total");
  validateCount(hits, "hits");
  if (hits > total) {
    throw new RangeError("hits cannot exceed total");
  }
  if (total === 0) {
    return 0;
  }
  return roundPercentage((hits / total) * 100);
}
