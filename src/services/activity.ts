import { desc, eq } from "drizzle-orm";
import { journalEntries, ledgerAccounts, postings } from "@/db/schema";
import type { DB } from "@/db/types";
import { fromMinor, type Currency } from "@/lib/money";

/** Ledger movements on the user's own accounts, newest first. */
export async function listActivity(db: DB, userId: string) {
  const rows = await db
    .select({
      entryId: journalEntries.id,
      kind: journalEntries.kind,
      description: journalEntries.description,
      metadata: journalEntries.metadata,
      createdAt: journalEntries.createdAt,
      amount: postings.amount,
      currency: postings.currency,
    })
    .from(postings)
    .innerJoin(journalEntries, eq(postings.entryId, journalEntries.id))
    .innerJoin(ledgerAccounts, eq(postings.accountId, ledgerAccounts.id))
    .where(eq(ledgerAccounts.userId, userId))
    .orderBy(desc(journalEntries.createdAt))
    .limit(60);

  // A conversion touches two of the user's accounts: show it as one item.
  const byEntry = new Map<string, { id: string; kind: string; description: string | null; createdAt: Date; metadata: unknown; legs: { amount: string; currency: Currency }[] }>();
  for (const r of rows) {
    const item = byEntry.get(r.entryId) ?? {
      id: r.entryId,
      kind: r.kind,
      description: r.description,
      createdAt: r.createdAt,
      metadata: r.metadata,
      legs: [],
    };
    item.legs.push({ amount: fromMinor(r.amount, r.currency as Currency), currency: r.currency as Currency });
    byEntry.set(r.entryId, item);
  }
  return [...byEntry.values()];
}
