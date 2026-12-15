import type { DB } from "@/db/types";
import { getBalance, type HoldLeg, type Line, systemAccount, userAccount } from "@/lib/ledger";
import { CURRENCIES, CURRENCY_CODES, type Currency, fromMinor, isCurrency, RATE_SCALE } from "@/lib/money";
import { mockRateE8 } from "@/providers/mock/rates";

/** Purchases settle in USD cents. Default: no-FX balances first, then the rest. */
export const DEFAULT_SPEND_ORDER: Currency[] = ["USD", "USDC", "AED", "EUR", "EURC"];

/** Card FX uses the indicative rate. In production the FX partner locks a rate at authorization. */
const usdPerUnitE8 = (c: Currency) => mockRateE8(c, "USD");
const pow10 = (c: Currency) => 10n ** BigInt(CURRENCIES[c].decimals);

/** Whole USD cents that `amount` (minor units of `c`) is worth, rounded down. */
export const toUsdCents = (amount: bigint, c: Currency) => (amount * usdPerUnitE8(c) * 100n) / (RATE_SCALE * pow10(c));

/** Minor units of `c` needed to cover `cents`, rounded up so Amper is never short. */
const fromUsdCents = (cents: bigint, c: Currency) => {
  const num = cents * RATE_SCALE * pow10(c);
  const den = usdPerUnitE8(c) * 100n;
  return (num + den - 1n) / den;
};

export function normalizeSpendOrder(order: unknown): Currency[] {
  const list = Array.isArray(order) ? order.filter((c): c is Currency => typeof c === "string" && isCurrency(c)) : [];
  const unique = [...new Set(list)];
  return [...unique, ...DEFAULT_SPEND_ORDER.filter((c) => !unique.includes(c))].filter((c) => CURRENCY_CODES.includes(c));
}

export type SpendLeg = { currency: Currency; amount: bigint; usdCents: bigint };

/**
 * Walk the user's balances in their spend order, taking as much as each one
 * can cover until the purchase is paid. Returns null when all of them
 * together fall short. Balances are read without locks here; placing the
 * holds re-checks every leg under a lock, so a race can only decline.
 */
export async function planSpend(db: DB, userId: string, order: Currency[], amountCents: bigint): Promise<SpendLeg[] | null> {
  let remaining = amountCents;
  const legs: SpendLeg[] = [];
  for (const currency of order) {
    if (remaining === 0n) break;
    const { available } = await getBalance(db, userAccount(userId, currency));
    if (available <= 0n) continue;
    const usdCents = toUsdCents(available, currency) < remaining ? toUsdCents(available, currency) : remaining;
    if (usdCents === 0n) continue;
    legs.push({ currency, amount: fromUsdCents(usdCents, currency), usdCents });
    remaining -= usdCents;
  }
  return remaining === 0n ? legs : null;
}

export const cardGroup = (authId: string) => `card-auth:${authId}`;

export function holdLegs(userId: string, authId: string, legs: SpendLeg[]): HoldLeg[] {
  return legs.map((leg, i) => ({
    reference: `${cardGroup(authId)}:${i}-${leg.currency}`,
    account: userAccount(userId, leg.currency),
    currency: leg.currency,
    amount: leg.amount,
    usdCents: leg.usdCents,
  }));
}

/**
 * Ledger lines for a cleared purchase. Each leg pays its share of the final
 * amount (which can be lower than the authorization). USD and USDC go to card
 * settlement 1:1; other currencies pass through the FX desk into USD first.
 */
export function clearingLines(
  userId: string,
  legs: { currency: Currency; amount: bigint; usdCents: bigint }[],
  clearedCents: bigint,
): Line[] {
  const lines: Line[] = [];
  let remaining = clearedCents;
  for (const leg of legs) {
    if (remaining === 0n) break;
    const cents = leg.usdCents < remaining ? leg.usdCents : remaining;
    const amount = cents === leg.usdCents ? leg.amount : (leg.amount * cents + leg.usdCents - 1n) / leg.usdCents;
    remaining -= cents;
    const c = leg.currency;
    lines.push({ account: userAccount(userId, c), amount: -amount, currency: c });
    if (c === "USD" || c === "USDC") {
      lines.push({ account: systemAccount("card:settlement", c), amount, currency: c });
    } else {
      lines.push({ account: systemAccount("fx", c), amount, currency: c });
      lines.push({ account: systemAccount("fx", "USD"), amount: -cents, currency: "USD" });
      lines.push({ account: systemAccount("card:settlement", "USD"), amount: cents, currency: "USD" });
    }
  }
  return lines;
}

/**
 * What a card purchase of `amountCents` would take from each balance right
 * now, using the same plan the authorization uses. `legs` is null when all
 * balances together fall short.
 */
export async function previewSpend(db: DB, userId: string, spendOrder: unknown, amountCents: bigint) {
  const order = normalizeSpendOrder(spendOrder);
  const legs = await planSpend(db, userId, order, amountCents);
  return {
    amountCents: amountCents.toString(),
    covered: legs !== null,
    legs: (legs ?? []).map((l) => ({ currency: l.currency, amount: fromMinor(l.amount, l.currency), usdCents: l.usdCents.toString() })),
  };
}
