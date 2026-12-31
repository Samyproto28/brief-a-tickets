import { describe, expect, it } from "vitest";
import {
  percentageOf,
  percentileNearestRank,
  roundPercentage,
  wilsonInterval95,
  type WilsonInterval,
} from "../../src/metrics/index.js";

describe("wilsonInterval95", () => {
  it("computes the standard Wilson score interval with fixed z", () => {
    const half: WilsonInterval = wilsonInterval95(50, 100);
    expect(half.low).toBeCloseTo(0.4038315303659956, 12);
    expect(half.high).toBeCloseTo(0.5961684696340044, 12);
  });

  it("handles zero and full success within [0, 1]", () => {
    const none = wilsonInterval95(0, 10);
    expect(none.low).toBe(0);
    expect(none.high).toBeCloseTo(0.2775327998628892, 12);

    const all = wilsonInterval95(10, 10);
    expect(all.low).toBeCloseTo(0.7224672001371107, 12);
    expect(all.high).toBe(1);

    const allSmall = wilsonInterval95(1, 1);
    expect(allSmall.low).toBeCloseTo(0.20654931437723745, 12);
    expect(allSmall.high).toBe(1);
  });

  it("returns [0, 1] for an empty sample", () => {
    expect(wilsonInterval95(0, 0)).toEqual({ low: 0, high: 1 });
  });

  it("keeps interval bounds ordered and clamped for intermediate samples", () => {
    const interval = wilsonInterval95(17, 20);
    expect(interval.low).toBeCloseTo(0.6395811352592431, 12);
    expect(interval.high).toBeCloseTo(0.9476312541037835, 12);
    expect(interval.low).toBeGreaterThanOrEqual(0);
    expect(interval.high).toBeLessThanOrEqual(1);
    expect(interval.low).toBeLessThanOrEqual(interval.high);
  });

  it("rejects invalid counts and hits above total", () => {
    expect(() => wilsonInterval95(1, 0)).toThrow(RangeError);
    expect(() => wilsonInterval95(-1, 10)).toThrow(RangeError);
    expect(() => wilsonInterval95(1, -10)).toThrow(RangeError);
    expect(() => wilsonInterval95(11, 10)).toThrow(RangeError);
    expect(() => wilsonInterval95(1.5, 10)).toThrow(RangeError);
    expect(() => wilsonInterval95(1, 10.5)).toThrow(RangeError);
    expect(() => wilsonInterval95(Number.NaN, 10)).toThrow(RangeError);
  });
});

describe("percentileNearestRank", () => {
  it("returns null for an empty list at any valid percentile", () => {
    expect(percentileNearestRank([], 0)).toBeNull();
    expect(percentileNearestRank([], 50)).toBeNull();
    expect(percentileNearestRank([], 95)).toBeNull();
    expect(percentileNearestRank([], 100)).toBeNull();
  });

  it("handles a single value at every boundary", () => {
    expect(percentileNearestRank([42], 0)).toBe(42);
    expect(percentileNearestRank([42], 50)).toBe(42);
    expect(percentileNearestRank([42], 95)).toBe(42);
    expect(percentileNearestRank([42], 100)).toBe(42);
  });

  it("uses ceil(p/100 * n) as the 1-indexed rank for n=2 and n=3", () => {
    expect(percentileNearestRank([10, 20], 50)).toBe(10);
    expect(percentileNearestRank([10, 20], 95)).toBe(20);
    expect(percentileNearestRank([30, 10, 20], 50)).toBe(20);
    expect(percentileNearestRank([30, 10, 20], 95)).toBe(30);
    expect(percentileNearestRank([30, 10, 20], 0)).toBe(10);
    expect(percentileNearestRank([30, 10, 20], 100)).toBe(30);
  });

  it("handles n=4, duplicates and unsorted input without mutating it", () => {
    const unsorted = [4, 1, 3, 2];
    expect(percentileNearestRank(unsorted, 25)).toBe(1);
    expect(percentileNearestRank(unsorted, 50)).toBe(2);
    expect(percentileNearestRank(unsorted, 75)).toBe(3);
    expect(percentileNearestRank(unsorted, 95)).toBe(4);
    expect(unsorted).toEqual([4, 1, 3, 2]);

    expect(percentileNearestRank([9, 5, 9, 5], 50)).toBe(5);
    expect(percentileNearestRank([9, 5, 9, 5], 95)).toBe(9);
  });

  it("rejects invalid percentiles and non-finite values", () => {
    expect(() => percentileNearestRank([1, 2], -1)).toThrow(RangeError);
    expect(() => percentileNearestRank([1, 2], 101)).toThrow(RangeError);
    expect(() => percentileNearestRank([1, 2], Number.NaN)).toThrow(RangeError);
    expect(() => percentileNearestRank([1, 2], Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => percentileNearestRank([1, Number.NaN], 50)).toThrow(RangeError);
    expect(() => percentileNearestRank([], -1)).toThrow(RangeError);
  });
});

describe("percent presentation helpers", () => {
  it("rounds percentages to two decimals", () => {
    expect(roundPercentage(84.9)).toBe(84.9);
    expect(roundPercentage(85)).toBe(85);
    expect(roundPercentage(66.6666666)).toBe(66.67);
    expect(roundPercentage(100)).toBe(100);
  });

  it("computes rates from integer counts without changing exact values", () => {
    expect(percentageOf(849, 1000)).toBe(84.9);
    expect(percentageOf(85, 100)).toBe(85);
    expect(percentageOf(999, 1000)).toBe(99.9);
    expect(percentageOf(1000, 1000)).toBe(100);
    expect(percentageOf(0, 0)).toBe(0);
    expect(percentageOf(2, 3)).toBe(66.67);
    expect(() => percentageOf(101, 100)).toThrow(RangeError);
    expect(() => percentageOf(-1, 10)).toThrow(RangeError);
  });
});
