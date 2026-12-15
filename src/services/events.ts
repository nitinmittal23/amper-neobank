import { and, eq } from "drizzle-orm";
import { cards, providerEvents, users } from "@/db/schema";
import type { DB } from "@/db/types";
import {
  holdsInGroup,
  InsufficientFundsError,
  placeHoldGroup,
  postEntry,
  releaseHoldGroup,
  settleHoldGroup,
  systemAccount,
  userAccount,
} from "@/lib/ledger";
import { toMinor, type Currency } from "@/lib/money";
import type { NormalizedEvent } from "@/providers/types";
import { cardGroup, clearingLines, holdLegs, normalizeSpendOrder, planSpend } from "./spend";
import { getUserByCustomerId, openAllAccounts } from "./users";
import { completeWithdrawal, failWithdrawal } from "./withdrawals";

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
      await openAllAccounts(db, user.id);
      return { status: "processed" };
    }

    case "deposit.fiat.completed":
    case "deposit.crypto.confirmed": {
      const user = await userForCustomer(db, event.data.customerId);
      const currency = event.data.currency as Currency;
      const amount = toMinor(event.data.amount, currency);
      const network = "network" in event.data ? event.data.network : undefined;
      // Each chain gets its own clearing account, so balances can be reconciled per chain.
      const clearing =
        event.type === "deposit.fiat.completed" ? `${provider}:clearing` : network === "solana" ? "solana:clearing" : "chain:clearing";
      await postEntry(db, {
        idempotencyKey: `${provider}:${event.id}`,
        kind: event.type,
        description: `Deposit ${event.data.amount} ${currency}`,
        metadata: {
          eventId: event.id,
          ...("txHash" in event.data ? { txHash: event.data.txHash, from: event.data.from, network: network ?? "base" } : {}),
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
      const group = cardGroup(event.data.authId);
      // A repeated authorization gets the same answer without reserving twice.
      if ((await holdsInGroup(db, group)).some((h) => h.status === "pending")) return { status: "approved" };
      const [owner] = await db.select().from(users).where(eq(users.id, card.userId));
      const order = normalizeSpendOrder(owner?.spendOrder);
      const legs = await planSpend(db, card.userId, order, BigInt(event.data.amountCents));
      if (!legs) return { status: "declined", reason: "insufficient_funds" };
      try {
        await placeHoldGroup(db, group, holdLegs(card.userId, event.data.authId, legs));
        return { status: "approved" };
      } catch (err) {
        if (err instanceof InsufficientFundsError) return { status: "declined", reason: "insufficient_funds" };
        throw err;
      }
    }

    case "card.clearing": {
      const card = await cardFor(db, event.data.providerCardId);
      const group = cardGroup(event.data.authId);
      const legs = (await holdsInGroup(db, group)).map((h) => ({
        currency: h.currency as Currency,
        amount: h.amount,
        usdCents: h.usdCents ?? 0n,
      }));
      await settleHoldGroup(db, group, {
        idempotencyKey: `${provider}:${event.id}`,
        kind: "card.clearing",
        description: `Card spend ${event.data.amountCents} cents`,
        lines: clearingLines(card.userId, legs, BigInt(event.data.amountCents)),
      });
      return { status: "processed" };
    }

    case "card.reversal": {
      await releaseHoldGroup(db, cardGroup(event.data.authId));
      return { status: "processed" };
    }

    case "withdrawal.completed": {
      await completeWithdrawal(db, provider, event.id, event.data.providerRef);
      return { status: "processed" };
    }

    case "withdrawal.failed": {
      await failWithdrawal(db, event.data.providerRef, event.data.reason);
      return { status: "processed" };
    }
  }
}
