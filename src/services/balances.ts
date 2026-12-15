import type { DB } from "@/db/types";
import { getBalance, userAccount } from "@/lib/ledger";
import { convertMinor, CURRENCIES, CURRENCY_CODES, type Currency, fromMinor } from "@/lib/money";
import { mockRateE8 } from "@/providers/mock/rates";
import { toUsdCents } from "./spend";

/** Fiat sits in bank accounts at the ramp partner (Due); stablecoins sit in the Amper custody wallet. */
export const balanceGroup = (c: Currency) => (CURRENCIES[c].kind === "fiat" ? "bank" : "wallet");

/** Indicative only, from sandbox rates. */
const usd = (minor: bigint, c: Currency) => fromMinor(convertMinor(minor, c, "USD", mockRateE8(c, "USD")), "USD");

export async function getBalances(db: DB, userId: string) {
  return Promise.all(
    CURRENCY_CODES.map(async (currency) => {
      const b = await getBalance(db, userAccount(userId, currency));
      return {
        currency,
        kind: CURRENCIES[currency].kind,
        group: balanceGroup(currency),
        ledger: fromMinor(b.ledger, currency),
        held: fromMinor(b.held, currency),
        available: fromMinor(b.available, currency),
        usdValue: usd(b.ledger, currency),
        availableUsd: usd(b.available, currency),
        heldUsd: usd(b.held, currency),
        /** What the card can take from this balance right now, in whole USD cents. */
        spendableCents: (b.available > 0n ? toUsdCents(b.available, currency) : 0n).toString(),
      };
    }),
  );
}

export type BalanceRow = Awaited<ReturnType<typeof getBalances>>[number];

/** Totals in USD for the home screen. The card can spend `spendable` across all balances combined. */
export function summarize(rows: BalanceRow[]) {
  const sum = (pick: (r: BalanceRow) => string, only?: "bank" | "wallet") =>
    rows.filter((r) => !only || r.group === only).reduce((s, r) => s + Number(pick(r)), 0).toFixed(2);
  const spendableCents = rows.reduce((s, r) => s + BigInt(r.spendableCents), 0n);
  return {
    total: sum((r) => r.usdValue),
    available: sum((r) => r.availableUsd),
    held: sum((r) => r.heldUsd),
    bank: sum((r) => r.usdValue, "bank"),
    wallet: sum((r) => r.usdValue, "wallet"),
    spendable: fromMinor(spendableCents, "USD"),
  };
}
