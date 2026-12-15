import { and, eq } from "drizzle-orm";
import { cards, providerEvents, users } from "@/db/schema";
import type { DB } from "@/db/types";
import { InsufficientFundsError, placeHold, postEntry, releaseHold, settleHold, systemAccount, userAccount } from "@/lib/ledger";
import { toMinor, type Currency } from "@/lib/money";
import type { NormalizedEvent } from "@/providers/types";
import { getUserByCustomerId, openAllBankAccounts } from "./users";

/** Card amounts arrive in USD cents; cards spend from USDC (6 decimals) at 1:1. */
const centsToUsdcMinor = (cents: bigint) => cents * 10_000n;

export type EventResult =
  | { status: "duplicate" }
  | { status: "processed" }
  | { status: "approved" }
  | { status: "declined"; reason: string };

/**
 * Store the raw event, then apply it to the ledger. Safe to call twice with
 * the same event: the unique (provider, event_id) row stops a second run, and
 * every ledger write is idempotent on the event id as a second guard.
 */
export async function handleEvent(db: DB, provider: string, event: NormalizedEvent): Promise<EventResult> {
  const [stored] = await db
    .insert(providerEvents)
    .values({ provider, eventId: event.id, type: event.type, payload: event })
    .onConflictDoNothing()
    .returning();
  if (!stored) {
    const [prior] = await db
      .select()
      .from(providerEvents)
      .where(and(eq(providerEvents.provider, provider), eq(providerEvents.eventId, event.id)));
    // Card authorizations need an answer every time, so they re-run (placeHold is idempotent).
    if (prior?.processedAt && event.type !== "card.authorization") return { status: "duplicate" };
  }

  try {
    const result = await apply(db, provider, event);
    await db
      .update(providerEvents)
      .set({ processedAt: new Date(), error: null })
      .where(and(eq(providerEvents.provider, provider), eq(providerEvents.eventId, event.id)));
    return result;
  } catch (err) {
    await db
      .update(providerEvents)
      .set({ error: String(err) })
      .where(and(eq(providerEvents.provider, provider), eq(providerEvents.eventId, event.id)));
    throw err;
  }
}

async function userForCustomer(db: DB, customerId: string) {
  const user = await getUserByCustomerId(db, customerId);
  if (!user) throw new Error(`Unknown customer ${customerId}`);
  return user;
}

async function cardFor(db: DB, providerCardId: string) {
  const [card] = await db.select().from(cards).where(eq(cards.providerCardId, providerCardId));
  if (!card) throw new Error(`Unknown card ${providerCardId}`);
  return card;
}

async function apply(db: DB, provider: string, event: NormalizedEvent): Promise<EventResult> {
  switch (event.type) {
    case "kyc.approved": {
      const user = await userForCustomer(db, event.data.customerId);
      await db.update(users).set({ kycStatus: "approved" }).where(eq(users.id, user.id));
      await openAllBankAccounts(db, user.id);
      return { status: "processed" };
    }

    case "deposit.fiat.completed":
    case "deposit.crypto.confirmed": {
      const user = await userForCustomer(db, event.data.customerId);
      const currency = event.data.currency as Currency;
      const amount = toMinor(event.data.amount, currency);
      const clearing = event.type === "deposit.fiat.completed" ? `${provider}:clearing` : "chain:clearing";
      await postEntry(db, {
        idempotencyKey: `${provider}:${event.id}`,
        kind: event.type,
        description: `Deposit ${event.data.amount} ${currency}`,
        metadata: {
          eventId: event.id,
          ...("txHash" in event.data ? { txHash: event.data.txHash, from: event.data.from } : {}),
        },
        lines: [
          { account: systemAccount(clearing, currency), amount: -amount, currency },
          { account: userAccount(user.id, currency), amount, currency },
        ],
      });
      return { status: "processed" };
    }

    case "card.authorization": {
      const card = await cardFor(db, event.data.providerCardId);
      if (card.status !== "active") return { status: "declined", reason: "card_inactive" };
      const currency = card.fundingCurrency as Currency;
      try {
        await placeHold(db, {
          reference: `card-auth:${event.data.authId}`,
          account: userAccount(card.userId, currency),
          amount: centsToUsdcMinor(BigInt(event.data.amountCents)),
          currency,
        });
        return { status: "approved" };
      } catch (err) {
        if (err instanceof InsufficientFundsError) return { status: "declined", reason: "insufficient_funds" };
        throw err;
      }
    }

    case "card.clearing": {
      const card = await cardFor(db, event.data.providerCardId);
      const currency = card.fundingCurrency as Currency;
      const amount = centsToUsdcMinor(BigInt(event.data.amountCents));
      await settleHold(db, `card-auth:${event.data.authId}`, {
        idempotencyKey: `${provider}:${event.id}`,
        kind: "card.clearing",
        description: `Card spend ${event.data.amountCents} cents`,
        lines: [
          { account: userAccount(card.userId, currency), amount: -amount, currency },
          { account: systemAccount("card:settlement", currency), amount, currency },
        ],
      });
      return { status: "processed" };
    }

    case "card.reversal": {
      await releaseHold(db, `card-auth:${event.data.authId}`);
      return { status: "processed" };
    }
  }
}
