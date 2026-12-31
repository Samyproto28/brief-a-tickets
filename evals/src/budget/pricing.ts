import { formatNanoUsd, parseUsdToNanoUsd, type NanoUsd } from "./money.js";

export type PricingErrorCode = "price_missing" | "price_invalid";

const PRICING_ERROR_MESSAGES: Record<PricingErrorCode, string> = {
  price_missing: "Evaluation LLM price is missing",
  price_invalid: "Evaluation LLM price is invalid",
};

export class PricingError extends Error {
  readonly code: PricingErrorCode;

  constructor(code: PricingErrorCode) {
    super(PRICING_ERROR_MESSAGES[code]);
    this.name = "PricingError";
    this.code = code;
  }
}

export interface ResolvedPricing {
  readonly model: string;
  readonly isFree: boolean;
  readonly inputNanoUsdPerMtok: NanoUsd;
  readonly outputNanoUsdPerMtok: NanoUsd;
  readonly inputUsdPerMtok: string;
  readonly outputUsdPerMtok: string;
}

const INPUT_PRICE_ENV_KEY = "EVAL_LLM_PRICE_INPUT_PER_MTOK";
const OUTPUT_PRICE_ENV_KEY = "EVAL_LLM_PRICE_OUTPUT_PER_MTOK";

export function resolvePricing(input: {
  readonly model: string;
  readonly env: Record<string, string | undefined>;
}): ResolvedPricing {
  const isFree = input.model.endsWith(":free");

  let inputNanoUsdPerMtok: NanoUsd;
  let outputNanoUsdPerMtok: NanoUsd;
  if (isFree) {
    inputNanoUsdPerMtok = 0n;
    outputNanoUsdPerMtok = 0n;
  } else {
    inputNanoUsdPerMtok = parsePrice(input.env[INPUT_PRICE_ENV_KEY]);
    outputNanoUsdPerMtok = parsePrice(input.env[OUTPUT_PRICE_ENV_KEY]);
  }

  return {
    model: input.model,
    isFree,
    inputNanoUsdPerMtok,
    outputNanoUsdPerMtok,
    inputUsdPerMtok: formatCanonicalUsdPerMtok(inputNanoUsdPerMtok),
    outputUsdPerMtok: formatCanonicalUsdPerMtok(outputNanoUsdPerMtok),
  };
}

function parsePrice(rawValue: string | undefined): NanoUsd {
  if (rawValue === undefined) {
    throw new PricingError("price_missing");
  }
  try {
    return parseUsdToNanoUsd(rawValue, { allowZero: true });
  } catch {
    throw new PricingError("price_invalid");
  }
}

function formatCanonicalUsdPerMtok(value: NanoUsd): string {
  const formatted = formatNanoUsd(value);
  const trimmed = formatted.replace(/0+$/, "");
  return trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
}
