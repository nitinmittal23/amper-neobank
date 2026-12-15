import { desc, eq } from "drizzle-orm";
import { isAddress } from "viem";
import { users, withdrawals } from "@/db/schema";
import type { DB } from "@/db/types";
import { CONFIRMATIONS } from "@/lib/chain";
import { placeHold, releaseHold, settleHold, systemAccount, userAccount } from "@/lib/ledger";
import { fromMinor, type Currency } from "@/lib/money";
import { getProviders } from "@/providers";
import { getCustody } from "@/providers/custody";
import { handleEvent } from "./events";
import { ensureDepositWallet, getUser } from "./users";

export const withdrawalHold = (id: string) => `withdrawal:${id}`;

export type WithdrawalInput =
  | { rail: "bank"; currency: "AED" | "USD" | "EUR"; amount: bigint; destination: Record<string, string> }
  | { rail: "crypto"; currency: "USDC"; amount: bigint; destination: { address: string } };

function checkDestination(input: WithdrawalInput): Record<string, string> {
  if (input.rail === "crypto") {
    if (!isAddress(input.destination.address)) throw new Error("That isn't a valid wallet address");
    return { address: input.destination.address, network: "base-sepolia" };
  }
  const d = input.destination;
  if (!d.accountName?.trim()) throw new Error("Enter the account holder's name");
  if (input.currency === "USD") {
    if (!/^\d{4,17}$/.test(d.accountNumber ?? "") || !/^\d{9}$/.test(d.routingNumber ?? "")) {
      throw new Error("Enter a US account number and a 9-digit routing number");
    }
    return { accountName: d.accountName.trim(), accountNumber: d.accountNumber!, routingNumber: d.routingNumber! };
  }
  const iban = (d.iban ?? "").replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) throw new Error("Enter a valid IBAN");
  if (input.currency === "AED" && !iban.startsWith("AE")) throw new Error("AED withdrawals need a UAE IBAN");
  return { accountName: d.accountName.trim(), iban };
}

/**
 * Send money out. The amount is held first, so it can't be spent twice while
 * the payout is in flight; it is only debited once the bank or the chain
 * confirms, and released if the payout fails.
 */
export async function createWithdrawal(db: DB, userId: string, input: WithdrawalInput) {
  const user = await getUser(db, userId);
  if (!user) throw new Error("User not found");
  if (user.kycStatus !== "approved") throw new Error("Complete KYC before withdrawing");
  if (input.amount <= 0n) throw new Error("Enter an amount above zero");
  const destination = checkDestination(input);
  const currency = input.currency as Currency;

  const [row] = await db
    .insert(withdrawals)
    .values({ userId, rail: input.rail, currency, amount: input.amount, destination })
    .returning();
  try {
    await placeHold(db, {
      reference: withdrawalHold(row.id),
      account: userAccount(userId, currency),
      amount: input.amount,
      currency,
    });
  } catch (err) {
    await markFailed(db, row.id, "insufficient_funds");
    throw err;
  }

  try {
    if (input.rail === "bank") {
      const { ramp } = getProviders();
      const { payoutId } = await ramp.createPayout({
        customerId: user.providerCustomerId!,
        currency,
        amount: input.amount,
        destination,
        reference: row.id,
      });
      return setProviderRef(db, row.id, payoutId);
    }

    await ensureDepositWallet(db, userId);
    const [owner] = await db.select().from(users).where(eq(users.id, userId));
    const custody = getCustody();
    if (custody.onChainBalance) {
      // USDC that came from converting fiat isn't on chain yet (that needs the treasury), so check first.
      const onChain = await custody.onChainBalance(owner.depositAddress!);
      if (onChain < input.amount) {
        throw new Error(
          `Only ${fromMinor(onChain, "USDC")} USDC is on chain in your Amper wallet. USDC from conversions can be withdrawn once the treasury is set up.`,
        );
      }
    }
    const { txHash, simulated } = await custody.sendUsdc({
      walletId: owner.depositWalletId!,
      to: destination.address!,
      amount: input.amount,
      reference: row.id,
    });
    const sent = await setProviderRef(db, row.id, txHash);
    if (simulated) {
      await handleEvent(db, "chain", { id: `wd:${txHash}`, type: "withdrawal.completed", data: { providerRef: txHash } });
      return getWithdrawal(db, row.id);
    }
    return sent;
  } catch (err) {
    await releaseHold(db, withdrawalHold(row.id));
    await markFailed(db, row.id, "provider_error");
    throw err;
  }
}

async function setProviderRef(db: DB, id: string, providerRef: string) {
  const [row] = await db
    .update(withdrawals)
    .set({ providerRef, updatedAt: new Date() })
    .where(eq(withdrawals.id, id))
    .returning();
  return row;
}

async function markFailed(db: DB, id: string, reason: string) {
  await db
    .update(withdrawals)
    .set({ status: "failed", failureReason: reason, updatedAt: new Date() })
    .where(eq(withdrawals.id, id));
}

export async function getWithdrawal(db: DB, id: string) {
  const [row] = await db.select().from(withdrawals).where(eq(withdrawals.id, id));
  return row;
}

export async function listWithdrawals(db: DB, userId: string) {
  return db.select().from(withdrawals).where(eq(withdrawals.userId, userId)).orderBy(desc(withdrawals.createdAt)).limit(50);
}

/** Called from the event handler when the bank or the chain confirms. */
export async function completeWithdrawal(db: DB, provider: string, eventId: string, providerRef: string) {
  const [row] = await db.select().from(withdrawals).where(eq(withdrawals.providerRef, providerRef));
  if (!row) throw new Error(`Unknown withdrawal ${providerRef}`);
  if (row.status !== "pending") return;
  const currency = row.currency as Currency;
  const clearing = row.rail === "bank" ? "due:clearing" : "chain:clearing";
  await settleHold(db, withdrawalHold(row.id), {
    idempotencyKey: `${provider}:${eventId}`,
    kind: "withdrawal",
    description: row.rail === "bank" ? "Bank withdrawal" : "USDC withdrawal",
    metadata: { withdrawalId: row.id, ...(row.rail === "crypto" ? { txHash: providerRef } : {}) },
    lines: [
      { account: userAccount(row.userId, currency), amount: -row.amount, currency },
      { account: systemAccount(clearing, currency), amount: row.amount, currency },
    ],
  });
  await db.update(withdrawals).set({ status: "completed", updatedAt: new Date() }).where(eq(withdrawals.id, row.id));
}

export async function failWithdrawal(db: DB, providerRef: string, reason: string) {
  const [row] = await db.select().from(withdrawals).where(eq(withdrawals.providerRef, providerRef));
  if (!row) throw new Error(`Unknown withdrawal ${providerRef}`);
  if (row.status !== "pending") return;
  await releaseHold(db, withdrawalHold(row.id));
  await markFailed(db, row.id, reason);
}

/** The parts of a viem client needed to confirm sent USDC. */
export type ReceiptReader = {
  getBlockNumber(): Promise<bigint>;
  getTransactionReceipt(args: { hash: `0x${string}` }): Promise<{ status: "success" | "reverted"; blockNumber: bigint }>;
};

/** Check sent USDC withdrawals on chain and complete or fail them. */
export async function confirmCryptoWithdrawals(db: DB, chain: ReceiptReader) {
  const pending = (await db.select().from(withdrawals).where(eq(withdrawals.status, "pending"))).filter(
    (w) => w.rail === "crypto" && w.providerRef,
  );
  if (!pending.length) return { confirmed: 0 };
  const head = await chain.getBlockNumber();
  let confirmed = 0;
  for (const w of pending) {
    let receipt;
    try {
      receipt = await chain.getTransactionReceipt({ hash: w.providerRef as `0x${string}` });
    } catch {
      continue; // not mined yet
    }
    if (receipt.blockNumber > head - CONFIRMATIONS) continue;
    const event =
      receipt.status === "success"
        ? ({ id: `wd:${w.providerRef}`, type: "withdrawal.completed", data: { providerRef: w.providerRef! } } as const)
        : ({ id: `wd:${w.providerRef}`, type: "withdrawal.failed", data: { providerRef: w.providerRef!, reason: "reverted" } } as const);
    await handleEvent(db, "chain", event);
    confirmed++;
  }
  return { confirmed };
}
