import type { DB } from "@/db/types";
import { getBalance, userAccount } from "@/lib/ledger";
import { convertMinor, CURRENCIES, CURRENCY_CODES, fromMinor } from "@/lib/money";
import { mockRateE8 } from "@/providers/mock/rates";

export async function getBalances(db: DB, userId: string) {
  return Promise.all(
    CURRENCY_CODES.map(async (currency) => {
      const b = await getBalance(db, userAccount(userId, currency));
      return {
        currency,
        kind: CURRENCIES[currency].kind,
        ledger: fromMinor(b.ledger, currency),
        held: fromMinor(b.held, currency),
        available: fromMinor(b.available, currency),
        /** Indicative only, from sandbox rates. */
        usdValue: fromMinor(convertMinor(b.ledger, currency, "USD", mockRateE8(currency, "USD")), "USD"),
      };
    }),
  );
}
