import { randomUUID } from "node:crypto";
import type { DB } from "@/db/types";
import { placeHold, releaseHold, settleHold, systemAccount, userAccount } from "@/lib/ledger";
import type { Currency } from "@/lib/money";
import { getProviders } from "@/providers";

/**
 * Convert between any two of the user's balances (fiat to stablecoin and back).
 * Holds the source funds, takes a provider quote, then books both legs against
 * the FX system accounts in one entry. With the mock provider this settles at
 * once; with Due the settle step moves to the transfer-completed webhook.
 */
export async function convert(db: DB, input: { userId: string; from: Currency; to: Currency; amount: bigint }) {
  if (input.from === input.to) throw new Error("Pick two different currencies");
  const { ramp } = getProviders();
  const reference = `convert:${randomUUID()}`;
  const source = userAccount(input.userId, input.from);

  await placeHold(db, { reference, account: source, amount: input.amount, currency: input.from });
  try {
    const quote = await ramp.getQuote({ from: input.from, to: input.to, amount: input.amount });
    if (quote.expiresAt < new Date()) throw new Error("Quote expired");
    await settleHold(db, reference, {
      idempotencyKey: reference,
      kind: "convert",
      description: `Convert ${input.from} to ${input.to}`,
      metadata: { quoteId: quote.id, rateE8: quote.rateE8.toString() },
      lines: [
        { account: source, amount: -quote.amountIn, currency: input.from },
        { account: systemAccount("fx", input.from), amount: quote.amountIn, currency: input.from },
        { account: systemAccount("fx", input.to), amount: -quote.amountOut, currency: input.to },
        { account: userAccount(input.userId, input.to), amount: quote.amountOut, currency: input.to },
      ],
    });
    return quote;
  } catch (err) {
    await releaseHold(db, reference);
    throw err;
  }
}
