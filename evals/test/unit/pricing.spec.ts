import { describe, expect, it } from "vitest";
import { PricingError, resolvePricing, type PricingErrorCode } from "../../src/budget/index.js";

const INPUT_KEY = "EVAL_LLM_PRICE_INPUT_PER_MTOK";
const OUTPUT_KEY = "EVAL_LLM_PRICE_OUTPUT_PER_MTOK";
const PAID_MODEL = "test/paid-model";

function expectPricingError(action: () => unknown, code: PricingErrorCode): PricingError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(PricingError);
    if (!(error instanceof PricingError)) {
      throw error;
    }
    expect(error.name).toBe("PricingError");
    expect(error.code).toBe(code);
    expect(error.message.length).toBeGreaterThan(0);
    expect(error.cause).toBeUndefined();
    return error;
  }
  throw new Error("Expected pricing resolution to fail");
}

describe("resolvePricing", () => {
  it("resolves a :free model to zero without reading any environment", () => {
    const pricing = resolvePricing({ model: "google/gemma:free", env: {} });

    expect(pricing).toEqual({
      model: "google/gemma:free",
      isFree: true,
      inputNanoUsdPerMtok: 0n,
      outputNanoUsdPerMtok: 0n,
      inputUsdPerMtok: "0",
      outputUsdPerMtok: "0",
    });
  });

  it("ignores invalid env values for a :free model", () => {
    const pricing = resolvePricing({
      model: "vendor/free:free",
      env: {
        [INPUT_KEY]: "SENTINEL_INVALID_FREE",
        [OUTPUT_KEY]: "-1",
        LLM_PRICE_INPUT_PER_MTOK: "1",
        LLM_PRICE_OUTPUT_PER_MTOK: "2",
      },
    });

    expect(pricing.isFree).toBe(true);
    expect(pricing.inputNanoUsdPerMtok).toBe(0n);
    expect(pricing.outputNanoUsdPerMtok).toBe(0n);
    expect(pricing.inputUsdPerMtok).toBe("0");
    expect(pricing.outputUsdPerMtok).toBe("0");
  });

  it("resolves non-free models from the EVAL_* prices with lossless canonical decimals", () => {
    const cases: readonly {
      readonly input: string;
      readonly output: string;
      readonly inputNano: bigint;
      readonly outputNano: bigint;
      readonly inputUsd: string;
      readonly outputUsd: string;
    }[] = [
      {
        input: "1",
        output: "2",
        inputNano: 1_000_000_000n,
        outputNano: 2_000_000_000n,
        inputUsd: "1",
        outputUsd: "2",
      },
      {
        input: "0",
        output: "0.000000000",
        inputNano: 0n,
        outputNano: 0n,
        inputUsd: "0",
        outputUsd: "0",
      },
      {
        input: "0.000000001",
        output: "1.234567890",
        inputNano: 1n,
        outputNano: 1_234_567_890n,
        inputUsd: "0.000000001",
        outputUsd: "1.23456789",
      },
      {
        input: "1.50",
        output: "0.300000000",
        inputNano: 1_500_000_000n,
        outputNano: 300_000_000n,
        inputUsd: "1.5",
        outputUsd: "0.3",
      },
      {
        input: "12.345678901",
        output: "0.000000001",
        inputNano: 12_345_678_901n,
        outputNano: 1n,
        inputUsd: "12.345678901",
        outputUsd: "0.000000001",
      },
    ];

    for (const testCase of cases) {
      const pricing = resolvePricing({
        model: PAID_MODEL,
        env: {
          [INPUT_KEY]: testCase.input,
          [OUTPUT_KEY]: testCase.output,
        },
      });

      expect(pricing).toEqual({
        model: PAID_MODEL,
        isFree: false,
        inputNanoUsdPerMtok: testCase.inputNano,
        outputNanoUsdPerMtok: testCase.outputNano,
        inputUsdPerMtok: testCase.inputUsd,
        outputUsdPerMtok: testCase.outputUsd,
      });
    }
  });

  it("fails closed when either EVAL_* price is missing for a non-free model", () => {
    const missingCases: readonly Record<string, string | undefined>[] = [
      {},
      { [INPUT_KEY]: "1" },
      { [OUTPUT_KEY]: "2" },
      { [INPUT_KEY]: undefined, [OUTPUT_KEY]: "2" },
      { [INPUT_KEY]: "1", [OUTPUT_KEY]: undefined },
    ];

    for (const env of missingCases) {
      const error = expectPricingError(
        () => resolvePricing({ model: PAID_MODEL, env }),
        "price_missing",
      );
      expect(error.message).toBe("Evaluation LLM price is missing");
      expect(error.message).not.toContain(PAID_MODEL);
    }
  });

  it("fails closed on empty, signed, spaced, exponential, non-finite or over-precision prices", () => {
    const invalidValues = [
      "",
      " ",
      " 1",
      "1 ",
      "\t1",
      "1\n",
      "+1",
      "-1",
      "1e-6",
      "0.1234567890",
      "1.",
      ".5",
      "abc",
      "NaN",
      "Infinity",
      "1,5",
      "SENTINEL_PRICE_INVALID_06",
    ];

    for (const invalid of invalidValues) {
      for (const env of [
        { [INPUT_KEY]: invalid, [OUTPUT_KEY]: "1" },
        { [INPUT_KEY]: "1", [OUTPUT_KEY]: invalid },
      ]) {
        const error = expectPricingError(
          () => resolvePricing({ model: PAID_MODEL, env }),
          "price_invalid",
        );
        expect(error.message).toBe("Evaluation LLM price is invalid");
        if (invalid.trim().length > 0) {
          expect(error.message).not.toContain(invalid.trim());
        }
        expect(error.message).not.toContain("SENTINEL");
        expect(String(error.stack ?? "")).not.toContain("SENTINEL_PRICE_INVALID_06");
      }
    }
  });

  it("reads only the dedicated EVAL_* keys and never product LLM_PRICE_* variables", () => {
    expectPricingError(
      () =>
        resolvePricing({
          model: PAID_MODEL,
          env: {
            LLM_PRICE_INPUT_PER_MTOK: "1",
            LLM_PRICE_OUTPUT_PER_MTOK: "2",
          },
        }),
      "price_missing",
    );

    const pricing = resolvePricing({
      model: PAID_MODEL,
      env: {
        LLM_PRICE_INPUT_PER_MTOK: "invalid-product",
        LLM_PRICE_OUTPUT_PER_MTOK: "-1",
        [INPUT_KEY]: "0.5",
        [OUTPUT_KEY]: "1.25",
      },
    });

    expect(pricing.inputNanoUsdPerMtok).toBe(500_000_000n);
    expect(pricing.outputNanoUsdPerMtok).toBe(1_250_000_000n);
    expect(pricing.inputUsdPerMtok).toBe("0.5");
    expect(pricing.outputUsdPerMtok).toBe("1.25");
  });

  it("does not read process.env when no env object is passed", () => {
    const previousInput = process.env[INPUT_KEY];
    const previousOutput = process.env[OUTPUT_KEY];
    try {
      process.env[INPUT_KEY] = "1";
      process.env[OUTPUT_KEY] = "2";

      expectPricingError(() => resolvePricing({ model: PAID_MODEL, env: {} }), "price_missing");
    } finally {
      if (previousInput === undefined) {
        delete process.env[INPUT_KEY];
      } else {
        process.env[INPUT_KEY] = previousInput;
      }
      if (previousOutput === undefined) {
        delete process.env[OUTPUT_KEY];
      } else {
        process.env[OUTPUT_KEY] = previousOutput;
      }
    }
  });
});
