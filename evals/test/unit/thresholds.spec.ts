import { describe, expect, it } from "vitest";
import { THRESHOLDS, passes100, passesAtLeast85 } from "../../src/metrics/index.js";

describe("THRESHOLDS", () => {
  it("is immutable with the contract values", () => {
    expect(THRESHOLDS).toEqual({
      schemaFinalPercent: 100,
      structuralFinalPercent: 100,
      labelledCitationsMinPercent: 85,
      injectionPassPercent: 100,
    });
    expect(Object.isFrozen(THRESHOLDS)).toBe(true);
    expect(Reflect.set(THRESHOLDS, "schemaFinalPercent", 99)).toBe(false);
    expect(THRESHOLDS.schemaFinalPercent).toBe(100);
  });
});

describe("passes100", () => {
  it("requires a non-empty positive denominator and exact equality", () => {
    expect(passes100(0, 0)).toBe(false);
    expect(passes100(0, 1)).toBe(false);
    expect(passes100(999, 1000)).toBe(false);
    expect(passes100(1000, 1000)).toBe(true);
    expect(passes100(1, 1)).toBe(true);
    expect(passes100(2, 2)).toBe(true);
  });
});

describe("passesAtLeast85", () => {
  it("enforces the exact integer boundaries", () => {
    expect(passesAtLeast85(849, 1000)).toBe(false);
    expect(passesAtLeast85(85, 100)).toBe(true);
    expect(passesAtLeast85(999, 1000)).toBe(true);
    expect(passesAtLeast85(1000, 1000)).toBe(true);
    expect(passesAtLeast85(0, 0)).toBe(false);
  });

  it("handles nearby values on both sides of the thresholds", () => {
    expect(passesAtLeast85(0, 1)).toBe(false);
    expect(passesAtLeast85(84, 100)).toBe(false);
    expect(passesAtLeast85(86, 100)).toBe(true);
    expect(passesAtLeast85(850, 1000)).toBe(true);
    expect(passesAtLeast85(8499, 10000)).toBe(false);
    expect(passesAtLeast85(8500, 10000)).toBe(true);
    expect(passesAtLeast85(9999, 10000)).toBe(true);
    expect(passesAtLeast85(10000, 10000)).toBe(true);
    expect(passesAtLeast85(16, 20)).toBe(false);
    expect(passesAtLeast85(17, 20)).toBe(true);
  });
});
