import { randomUUID } from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import { cards, cardTransactions } from "@/db/schema";
import type { DB } from "@/db/types";
import { holdsInGroup, releaseHoldGroup } from "@/lib/ledger";
import { fromMinor, type Currency } from "@/lib/money";
import { getProviders } from "@/providers";
import { handleEvent } from "./events";
import { cardGroup } from "./spend";
import { getUser } from "./users";

export async function issueCard(db: DB, userId: string) {
  const user = await getUser(db, userId);
  if (!user) throw new Error("User not found");
  if (user.kycStatus !== "approved") throw new Error("Complete KYC before issuing a card");
  const existing = await listCards(db, userId);
  if (existing.length) return existing[0];
  const { cards: issuer } = getProviders();
  const { providerCardId, last4 } = await issuer.createCard({ userId });
  const [card] = await db.insert(cards).values({ userId, provider: issuer.name, providerCardId, last4 }).returning();
  return card;
}

export async function listCards(db: DB, userId: string) {
  return db.select().from(cards).where(eq(cards.userId, userId));
}

export async function listCardTransactions(db: DB, userId: string) {
  const userCards = await listCards(db, userId);
  if (!userCards.length) return [];
  return db
    .select()
    .from(cardTransactions)
    .where(inArray(cardTransactions.cardId, userCards.map((c) => c.id)))
    .orderBy(desc(cardTransactions.createdAt))
    .limit(50);
}

async function ownedCard(db: DB, userId: string, cardId: string) {
  const [card] = await db.select().from(cards).where(eq(cards.id, cardId));
  if (!card || card.userId !== userId) throw new Error("Card not found");
  return card;
}

/**
 * A sandbox purchase. Amper approves or declines against the ledger (holding
 * the funds across balances in the user's spend order), then sends the authorization to the issuer. If the issuer
 * declines, the hold is released.
 */
export async function simulatePurchase(
  db: DB,
  input: { userId: string; cardId: string; amountCents: bigint; merchant: string },
) {
  const card = await ownedCard(db, input.userId, input.cardId);
  const authId = randomUUID();
  const [row] = await db
    .insert(cardTransactions)
    .values({ cardId: card.id, authId, merchant: input.merchant, amountCents: input.amountCents, status: "pending" })
    .returning();

  const decision = await handleEvent(db, "amper", {
    id: `auth:${authId}`,
    type: "card.authorization",
    data: { providerCardId: card.providerCardId, authId, amountCents: input.amountCents.toString() },
  });
  if (decision.status === "declined") {
    const [declined] = await db
      .update(cardTransactions)
      .set({ status: "declined", declineReason: decision.reason, updatedAt: new Date() })
      .where(eq(cardTransactions.id, row.id))
      .returning();
    return declined;
  }

  const { cards: issuer } = getProviders();
  try {
    const res = await issuer.simulateAuthorization({
      providerCardId: card.providerCardId,
      amountCents: Number(input.amountCents),
      merchant: input.merchant,
    });
    if (!res.approved) {
      await releaseHoldGroup(db, cardGroup(authId));
      const [declined] = await db
        .update(cardTransactions)
        .set({ status: "declined", declineReason: res.result.toLowerCase(), providerTxId: res.providerTxId, updatedAt: new Date() })
        .where(eq(cardTransactions.id, row.id))
        .returning();
      return declined;
    }
    const legs = (await holdsInGroup(db, cardGroup(authId))).map((h) => ({
      currency: h.currency,
      amount: fromMinor(h.amount, h.currency as Currency),
      usdCents: (h.usdCents ?? 0n).toString(),
    }));
    const [approved] = await db
      .update(cardTransactions)
      .set({ providerTxId: res.providerTxId, legs, updatedAt: new Date() })
      .where(eq(cardTransactions.id, row.id))
      .returning();
    return approved;
  } catch (err) {
    await releaseHoldGroup(db, cardGroup(authId));
    await db
      .update(cardTransactions)
      .set({ status: "declined", declineReason: "issuer_error", updatedAt: new Date() })
      .where(eq(cardTransactions.id, row.id));
    throw err;
  }
}

async function pendingTransaction(db: DB, userId: string, transactionId: string) {
  const [tx] = await db.select().from(cardTransactions).where(eq(cardTransactions.id, transactionId));
  if (!tx) throw new Error("Transaction not found");
  const card = await ownedCard(db, userId, tx.cardId);
  if (tx.status !== "pending" || !tx.providerTxId) throw new Error("Only pending purchases can change");
  return { tx, card };
}

/** The merchant captures the purchase: the hold becomes a real debit. */
export async function settlePurchase(db: DB, input: { userId: string; transactionId: string }) {
  const { tx, card } = await pendingTransaction(db, input.userId, input.transactionId);
  const { cards: issuer } = getProviders();
  await issuer.simulateClearing({ providerTxId: tx.providerTxId!, amountCents: Number(tx.amountCents) });
  await handleEvent(db, "amper", {
    id: `clear:${tx.authId}`,
    type: "card.clearing",
    data: { providerCardId: card.providerCardId, authId: tx.authId, amountCents: tx.amountCents.toString() },
  });
  const [row] = await db
    .update(cardTransactions)
    .set({ status: "settled", updatedAt: new Date() })
    .where(eq(cardTransactions.id, tx.id))
    .returning();
  return row;
}

/** The merchant cancels before capture: the hold is released. */
export async function voidPurchase(db: DB, input: { userId: string; transactionId: string }) {
  const { tx, card } = await pendingTransaction(db, input.userId, input.transactionId);
  const { cards: issuer } = getProviders();
  await issuer.simulateVoid({ providerTxId: tx.providerTxId!, amountCents: Number(tx.amountCents) });
  await handleEvent(db, "amper", {
    id: `void:${tx.authId}`,
    type: "card.reversal",
    data: { providerCardId: card.providerCardId, authId: tx.authId },
  });
  const [row] = await db
    .update(cardTransactions)
    .set({ status: "voided", updatedAt: new Date() })
    .where(eq(cardTransactions.id, tx.id))
    .returning();
  return row;
}
