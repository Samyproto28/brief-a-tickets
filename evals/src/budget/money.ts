export type NanoUsd = bigint;

const NANO_PER_USD = 1_000_000_000n;
const TOKENS_PER_MTOK = 1_000_000n;
const USD_DECIMAL_PATTERN = /^\d+(?:\.\d{1,9})?$/;

export function parseUsdToNanoUsd(value: string, options: { allowZero: boolean }): NanoUsd {
  if (typeof value !== "string" || !USD_DECIMAL_PATTERN.test(value)) {
    throw new RangeError("Invalid USD amount");
  }

  const [wholePart = "0", fractionPart = ""] = value.split(".");
  const nanoUsd = BigInt(wholePart) * NANO_PER_USD + BigInt(fractionPart.padEnd(9, "0") || "0");

  if (!options.allowZero && nanoUsd === 0n) {
    throw new RangeError("USD amount must be greater than zero");
  }

  return nanoUsd;
}

export function formatNanoUsd(value: NanoUsd): string {
  if (typeof value !== "bigint" || value < 0n) {
    throw new RangeError("Invalid nano-USD value");
  }

  const whole = value / NANO_PER_USD;
  const fraction = value % NANO_PER_USD;
  return `${whole.toString()}.${fraction.toString().padStart(9, "0")}`;
}

export function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new RangeError("Denominator must be positive");
  }

  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder > 0n ? quotient + 1n : quotient;
}

export function costForTokens(tokens: number, priceNanoUsdPerMtok: NanoUsd): NanoUsd {
  if (!Number.isSafeInteger(tokens) || tokens < 0) {
    throw new RangeError("Invalid token count");
  }
  if (typeof priceNanoUsdPerMtok !== "bigint" || priceNanoUsdPerMtok < 0n) {
    throw new RangeError("Invalid token price");
  }

  return ceilDiv(BigInt(tokens) * priceNanoUsdPerMtok, TOKENS_PER_MTOK);
}
