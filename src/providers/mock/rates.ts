import type { Currency } from "@/lib/money";

/**
 * Made-up sandbox rates (scaled by 1e8), roughly in line with late-2026
 * markets. They exist only so the mock provider can quote. Real quotes come
 * from the provider.
 */
const USD_PER_UNIT: Record<Currency, bigint> = {
  USD: 100_000_000n,
  USDC: 100_000_000n,
  EUR: 108_000_000n,
  EURC: 108_000_000n,
  AED: 27_229_000n, // 1 / 3.6725 (AED is pegged to USD)
};

export function mockRateE8(from: Currency, to: Currency): bigint {
  return (USD_PER_UNIT[from] * 100_000_000n) / USD_PER_UNIT[to];
}
