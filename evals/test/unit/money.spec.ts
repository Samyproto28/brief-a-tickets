import { describe, expect, it } from "vitest";
import {
  ceilDiv,
  costForTokens,
  formatNanoUsd,
  parseUsdToNanoUsd,
  type NanoUsd,
} from "../../src/budget/index.js";

describe("parseUsdToNanoUsd", () => {
  it("parses exact decimal values with up to 9 decimals into bigint nano-USD", () => {
    const cases: readonly { readonly value: string; readonly expected: NanoUsd }[] = [
      { value: "0", expected: 0n },
      { value: "0.0", expected: 0n },
      { value: "0.000000000", expected: 0n },
      { value: "0.000000001", expected: 1n },
      { value: "0.001234567", expected: 1_234_567n },
      { value: "1", expected: 1_000_000_000n },
      { value: "12.345678901", expected: 12_345_678_901n },
      {
        value: "999999999999999999999.999999999",
        expected: 999_999_999_999_999_999_999_999_999_999n,
      },
    ];

    for (const testCase of cases) {
      expect(parseUsdToNanoUsd(testCase.value, { allowZero: true })).toBe(testCase.expected);
    }
  });

  it("keeps decimal addition exact without floating point errors", () => {
    const oneTenth: NanoUsd = parseUsdToNanoUsd("0.1", { allowZero: true });
    const twoTenths: NanoUsd = parseUsdToNanoUsd("0.2", { allowZero: true });
    const threeTenths: NanoUsd = parseUsdToNanoUsd("0.3", { allowZero: true });

    expect(oneTenth).toBe(100_000_000n);
    expect(twoTenths).toBe(200_000_000n);
    expect(oneTenth + twoTenths).toBe(threeTenths);
  });

  it("rejects malformed, signed, spaced, exponential, non-finite and over-precision values", () => {
    const invalidValues = [
      "",
      " ",
      " 1",
      "1 ",
      "\t1",
      "1\n",
      "+1",
      "-1",
      "1e3",
      "1E3",
      "0.1234567890",
      "1.",
      ".5",
      "1,5",
      "NaN",
      "Infinity",
      "abc",
      "1_000",
      "0x10",
      "SENTINEL_PRICE_06",
    ];

    for (const value of invalidValues) {
      try {
        parseUsdToNanoUsd(value, { allowZero: true });
        throw new Error(`Expected parsing to fail for ${JSON.stringify(value)}`);
      } catch (error) {
        expect(error).toBeInstanceOf(RangeError);
        const message = (error as Error).message;
        expect(message).toBe("Invalid USD amount");
        expect(message).not.toContain("SENTINEL");
      }
    }
  });

  it("rejects non-string runtime input", () => {
    for (const value of [null, undefined, 42, {}, []]) {
      expect(() => parseUsdToNanoUsd(value as unknown as string, { allowZero: true })).toThrow(
        RangeError,
      );
    }
  });

  it("rejects zero when allowZero is false and still accepts the smallest nano-USD", () => {
    for (const value of ["0", "0.0", "0.000000000"]) {
      expect(() => parseUsdToNanoUsd(value, { allowZero: false })).toThrow(RangeError);
    }
    expect(parseUsdToNanoUsd("0.000000001", { allowZero: false })).toBe(1n);
    expect(parseUsdToNanoUsd("1", { allowZero: false })).toBe(1_000_000_000n);
  });
});

describe("formatNanoUsd", () => {
  it("formats canonical decimals with exactly 9 fractional digits, including zero and large values", () => {
    const cases: readonly { readonly value: NanoUsd; readonly expected: string }[] = [
      { value: 0n, expected: "0.000000000" },
      { value: 1n, expected: "0.000000001" },
      { value: 999_999_999n, expected: "0.999999999" },
      { value: 1_000_000_000n, expected: "1.000000000" },
      { value: 1_234_567n, expected: "0.001234567" },
      { value: 12_345_678_901n, expected: "12.345678901" },
      {
        value: 999_999_999_999_999_999_999_999_999_999n,
        expected: "999999999999999999999.999999999",
      },
    ];

    for (const testCase of cases) {
      expect(formatNanoUsd(testCase.value)).toBe(testCase.expected);
    }
  });

  it("round-trips parsed values without precision loss", () => {
    for (const value of ["0", "0.000000001", "0.001234567", "12.345678901"]) {
      const nano = parseUsdToNanoUsd(value, { allowZero: true });
      expect(parseUsdToNanoUsd(formatNanoUsd(nano), { allowZero: true })).toBe(nano);
    }
  });

  it("rejects negative and non-bigint values", () => {
    expect(() => formatNanoUsd(-1n)).toThrow(RangeError);
    expect(() => formatNanoUsd(1 as unknown as NanoUsd)).toThrow(RangeError);
  });
});

describe("ceilDiv", () => {
  it("rounds non-negative and signed values toward positive infinity with a positive denominator", () => {
    const cases: readonly {
      readonly numerator: bigint;
      readonly denominator: bigint;
      readonly expected: bigint;
    }[] = [
      { numerator: 0n, denominator: 1n, expected: 0n },
      { numerator: 1n, denominator: 1n, expected: 1n },
      { numerator: 1n, denominator: 3n, expected: 1n },
      { numerator: 3n, denominator: 3n, expected: 1n },
      { numerator: 4n, denominator: 3n, expected: 2n },
      { numerator: 7n, denominator: 2n, expected: 4n },
      { numerator: -4n, denominator: 3n, expected: -1n },
      { numerator: -6n, denominator: 3n, expected: -2n },
      { numerator: 10n ** 30n + 1n, denominator: 10n ** 30n, expected: 2n },
    ];

    for (const testCase of cases) {
      expect(ceilDiv(testCase.numerator, testCase.denominator)).toBe(testCase.expected);
    }
  });

  it("rejects zero or negative denominators", () => {
    for (const denominator of [0n, -1n, -10n]) {
      expect(() => ceilDiv(10n, denominator)).toThrow(RangeError);
    }
  });
});

describe("costForTokens", () => {
  it("rounds each component up to the next nano-USD exactly", () => {
    const cases: readonly {
      readonly tokens: number;
      readonly price: NanoUsd;
      readonly expected: NanoUsd;
    }[] = [
      { tokens: 0, price: 1_234_567_890n, expected: 0n },
      { tokens: 1, price: 1n, expected: 1n },
      { tokens: 999_999, price: 1n, expected: 1n },
      { tokens: 1_000_000, price: 1n, expected: 1n },
      { tokens: 1_000_001, price: 1n, expected: 2n },
      { tokens: 1, price: 1_000_000_000n, expected: 1_000n },
      { tokens: 3, price: 333_333_333n, expected: 1_000n },
      { tokens: 1_000_000, price: 100_000_000n, expected: 100_000_000n },
      { tokens: 100, price: 0n, expected: 0n },
    ];

    for (const testCase of cases) {
      const cost = costForTokens(testCase.tokens, testCase.price);
      expect(cost).toBe(testCase.expected);
      expect(typeof cost).toBe("bigint");
    }
  });

  it("rounds per component instead of rounding a combined fractional amount", () => {
    expect(costForTokens(1, 1n) + costForTokens(1, 1n)).toBe(2n);
    expect(costForTokens(2, 1n)).toBe(1n);
  });

  it("rejects invalid token counts and negative prices", () => {
    const invalidTokens = [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ];
    for (const tokens of invalidTokens) {
      expect(() => costForTokens(tokens, 1n)).toThrow(RangeError);
    }
    expect(() => costForTokens(1, -1n)).toThrow(RangeError);
    expect(() => costForTokens(1, 1 as unknown as NanoUsd)).toThrow(RangeError);
  });
});
