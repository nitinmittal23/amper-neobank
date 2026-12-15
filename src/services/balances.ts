import type { DB } from "@/db/types";
import { getBalance, userAccount } from "@/lib/ledger";
import { CURRENCY_CODES, fromMinor } from "@/lib/money";

export async function getBalances(db: DB, userId: string) {
  return Promise.all(
    CURRENCY_CODES.map(async (currency) => {
      const b = await getBalance(db, userAccount(userId, currency));
      return {
        currency,
        ledger: fromMinor(b.ledger, currency),
        held: fromMinor(b.held, currency),
        available: fromMinor(b.available, currency),
      };
    }),
  );
}
