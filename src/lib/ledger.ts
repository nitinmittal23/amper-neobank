import { and, eq, sql } from "drizzle-orm";
import { holds, journalEntries, ledgerAccounts, postings } from "@/db/schema";
import type { DB } from "@/db/types";
import type { Currency } from "./money";

export class LedgerError extends Error {}
export class InsufficientFundsError extends LedgerError {
  constructor(public accountCode: string, public available: bigint, public requested: bigint) {
    super(`Insufficient funds in ${accountCode}: available ${available}, requested ${requested}`);
  }
}

export type Line = { account: string; amount: bigint; currency: Currency };

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export const userAccount = (userId: string, currency: Currency) => `user:${userId}:${currency}`;
export const systemAccount = (name: string, currency: Currency) => `system:${name}:${currency}`;

/** Get or create a ledger account. System accounts may go negative; user accounts may not. */
export async function ensureAccount(db: DB | Tx, code: string, currency: Currency, userId?: string) {
  const isSystem = code.startsWith("system:");
  await db
    .insert(ledgerAccounts)
    .values({ code, currency, userId, allowNegative: isSystem })
    .onConflictDoNothing({ target: ledgerAccounts.code });
  const [account] = await db.select().from(ledgerAccounts).where(eq(ledgerAccounts.code, code));
  if (account.currency !== currency) {
    throw new LedgerError(`Account ${code} is ${account.currency}, not ${currency}`);
  }
  return account;
}

function validateLines(lines: Line[]) {
  if (lines.length < 2) throw new LedgerError("An entry needs at least two lines");
  const sums = new Map<string, bigint>();
  for (const line of lines) {
    if (line.amount === 0n) throw new LedgerError("Zero-amount lines are not allowed");
    sums.set(line.currency, (sums.get(line.currency) ?? 0n) + line.amount);
  }
  for (const [currency, sum] of sums) {
    if (sum !== 0n) throw new LedgerError(`Entry does not balance in ${currency} (off by ${sum})`);
  }
}

async function balanceOf(db: DB | Tx, accountId: string) {
  const [{ ledger }] = await db
    .select({ ledger: sql<string>`coalesce(sum(${postings.amount}), 0)` })
    .from(postings)
    .where(eq(postings.accountId, accountId));
  const [{ held }] = await db
    .select({ held: sql<string>`coalesce(sum(${holds.amount}), 0)` })
    .from(holds)
    .where(and(eq(holds.accountId, accountId), eq(holds.status, "pending")));
  const l = BigInt(ledger);
  const h = BigInt(held);
  return { ledger: l, held: h, available: l - h };
}

export async function getBalance(db: DB, code: string) {
  const [account] = await db.select().from(ledgerAccounts).where(eq(ledgerAccounts.code, code));
  if (!account) return { ledger: 0n, held: 0n, available: 0n };
  return balanceOf(db, account.id);
}

async function lockAccount(tx: Tx, accountId: string) {
  await tx.select().from(ledgerAccounts).where(eq(ledgerAccounts.id, accountId)).for("update");
}

type PostInput = {
  idempotencyKey: string;
  kind: string;
  description?: string;
  metadata?: Record<string, unknown>;
  lines: Line[];
  /** Holds whose funds this entry consumes, so they don't count against available balance. */
  settlesHolds?: string[];
};

async function postInTx(tx: Tx, input: PostInput) {
  const [existing] = await tx
    .select()
    .from(journalEntries)
    .where(eq(journalEntries.idempotencyKey, input.idempotencyKey));
  if (existing) return { entry: existing, created: false };

  const accounts: (typeof ledgerAccounts.$inferSelect)[] = [];
  for (const line of input.lines) {
    const account = await ensureAccount(tx, line.account, line.currency);
    await lockAccount(tx, account.id);
    accounts.push(account);
  }

  for (const ref of input.settlesHolds ?? []) {
    await tx.update(holds).set({ status: "settled" }).where(and(eq(holds.reference, ref), eq(holds.status, "pending")));
  }

  const [entry] = await tx
    .insert(journalEntries)
    .values({
      idempotencyKey: input.idempotencyKey,
      kind: input.kind,
      description: input.description,
      metadata: input.metadata,
    })
    .returning();

  await tx.insert(postings).values(
    input.lines.map((line, i) => ({
      entryId: entry.id,
      accountId: accounts[i].id,
      amount: line.amount,
      currency: line.currency,
    })),
  );

  for (const [i, line] of input.lines.entries()) {
    const account = accounts[i];
    if (line.amount < 0n && !account.allowNegative) {
      const { available } = await balanceOf(tx, account.id);
      if (available < 0n) throw new InsufficientFundsError(account.code, available - line.amount, -line.amount);
    }
  }

  return { entry, created: true };
}

/**
 * Post a balanced journal entry. Idempotent on `idempotencyKey`: posting the
 * same key twice returns the first entry and changes nothing.
 */
export async function postEntry(db: DB, input: PostInput) {
  validateLines(input.lines);
  return db.transaction((tx) => postInTx(tx, input));
}

/** Reserve funds on an account. Idempotent on `reference`. */
export async function placeHold(db: DB, input: { reference: string; account: string; amount: bigint; currency: Currency }) {
  if (input.amount <= 0n) throw new LedgerError("Hold amount must be positive");
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(holds).where(eq(holds.reference, input.reference));
    if (existing) return existing;
    const account = await ensureAccount(tx, input.account, input.currency);
    await lockAccount(tx, account.id);
    const { available } = await balanceOf(tx, account.id);
    if (!account.allowNegative && available < input.amount) {
      throw new InsufficientFundsError(account.code, available, input.amount);
    }
    const [hold] = await tx
      .insert(holds)
      .values({ reference: input.reference, accountId: account.id, amount: input.amount, currency: input.currency })
      .returning();
    return hold;
  });
}

/** Turn a pending hold into a posted entry. The settled amount may be lower than the hold. */
export async function settleHold(db: DB, reference: string, entry: Omit<PostInput, "settlesHolds">) {
  validateLines(entry.lines);
  return db.transaction(async (tx) => {
    const [hold] = await tx.select().from(holds).where(eq(holds.reference, reference));
    if (!hold) throw new LedgerError(`No hold ${reference}`);
    if (hold.status === "released") throw new LedgerError(`Hold ${reference} was released`);
    return postInTx(tx, { ...entry, settlesHolds: [reference] });
  });
}

export async function releaseHold(db: DB, reference: string) {
  const [hold] = await db
    .update(holds)
    .set({ status: "released" })
    .where(and(eq(holds.reference, reference), eq(holds.status, "pending")))
    .returning();
  return hold ?? null;
}
