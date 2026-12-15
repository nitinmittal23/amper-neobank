export const CURRENCIES = {
  USD: { decimals: 2, kind: "fiat" },
  EUR: { decimals: 2, kind: "fiat" },
  AED: { decimals: 2, kind: "fiat" },
  USDC: { decimals: 6, kind: "crypto" },
  EURC: { decimals: 6, kind: "crypto" },
} as const;

export type Currency = keyof typeof CURRENCIES;
export const CURRENCY_CODES = Object.keys(CURRENCIES) as Currency[];

export function isCurrency(value: string): value is Currency {
  return value in CURRENCIES;
}

/** Parse a decimal string ("12.34") into integer minor units for the currency. */
export function toMinor(amount: string, currency: Currency): bigint {
  const { decimals } = CURRENCIES[currency];
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) throw new Error(`Invalid amount: ${amount}`);
  const [, whole, frac = ""] = match;
  if (frac.length > decimals) {
    throw new Error(`${currency} supports at most ${decimals} decimals`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Format integer minor units as a decimal string. */
export function fromMinor(minor: bigint, currency: Currency): string {
  const { decimals } = CURRENCIES[currency];
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, "0");
  return `${negative ? "-" : ""}${whole}${decimals ? "." + frac : ""}`;
}

/** Rates are carried as integers scaled by 1e8 to keep all math in bigint. */
export const RATE_SCALE = 100_000_000n;

export function convertMinor(
  amountIn: bigint,
  from: Currency,
  to: Currency,
  rateE8: bigint,
): bigint {
  const dIn = BigInt(CURRENCIES[from].decimals);
  const dOut = BigInt(CURRENCIES[to].decimals);
  return (amountIn * rateE8 * 10n ** dOut) / (RATE_SCALE * 10n ** dIn);
}
