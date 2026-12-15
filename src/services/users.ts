import { and, eq, isNull } from "drizzle-orm";
import { depositInstructions, users } from "@/db/schema";
import type { DB } from "@/db/types";
import { ensureAccount, userAccount } from "@/lib/ledger";
import { CURRENCIES, CURRENCY_CODES, type Currency } from "@/lib/money";
import { getProviders } from "@/providers";
import { getCustody } from "@/providers/custody";

export async function createUser(
  db: DB,
  input: { email: string; name: string; privyUserId?: string; walletAddress?: string },
) {
  const { ramp } = getProviders();
  const { customerId } = await ramp.createCustomer(input);
  const [user] = await db
    .insert(users)
    .values({
      email: input.email.toLowerCase(),
      name: input.name,
      providerCustomerId: customerId,
      privyUserId: input.privyUserId,
      walletAddress: input.walletAddress,
    })
    .returning();
  for (const currency of CURRENCY_CODES) {
    await ensureAccount(db, userAccount(user.id, currency), currency, user.id);
  }
  return user;
}

export async function getUser(db: DB, userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  return user ?? null;
}

export async function getUserByCustomerId(db: DB, customerId: string) {
  const [user] = await db.select().from(users).where(eq(users.providerCustomerId, customerId));
  return user ?? null;
}

/**
 * The user's Amper-owned USDC deposit wallet, created on first use. Funds sent
 * here can only be moved by Amper, so the ledger and the chain always agree.
 */
export async function ensureDepositWallet(db: DB, userId: string) {
  const user = await getUser(db, userId);
  if (!user) throw new Error("User not found");
  if (user.depositAddress) return user.depositAddress;
  const custody = getCustody();
  const { walletId, address } = await custody.createDepositWallet(userId);
  await db
    .update(users)
    .set({ depositAddress: address, depositWalletId: walletId })
    .where(and(eq(users.id, userId), isNull(users.depositAddress)));
  return (await getUser(db, userId))!.depositAddress!;
}

/** The user's Amper-owned Solana deposit wallet, created on first use. */
export async function ensureSolanaDepositWallet(db: DB, userId: string) {
  const user = await getUser(db, userId);
  if (!user) throw new Error("User not found");
  if (user.solanaDepositAddress) return user.solanaDepositAddress;
  if (user.kycStatus !== "approved") throw new Error("Complete KYC before opening accounts");
  const { walletId, address } = await getCustody().createSolanaDepositWallet(userId);
  await db
    .update(users)
    .set({ solanaDepositAddress: address, solanaDepositWalletId: walletId })
    .where(and(eq(users.id, userId), isNull(users.solanaDepositAddress)));
  return (await getUser(db, userId))!.solanaDepositAddress!;
}

/** Issue bank details (fiat) or a deposit address (crypto). Requires approved KYC. */
export async function getOrCreateDepositInstructions(db: DB, userId: string, currency: Currency) {
  const user = await getUser(db, userId);
  if (!user) throw new Error("User not found");
  if (user.kycStatus !== "approved") throw new Error("Complete KYC before opening accounts");
  const existing = await existingFor(db, userId, currency);
  const crypto = CURRENCIES[currency].kind === "crypto";
  // Older accounts pointed crypto deposits at the user's own Privy wallet; move them to custody.
  if (existing && !(crypto && existing.provider === "privy")) return existing;

  if (crypto) {
    const address = await ensureDepositWallet(db, userId);
    const values = {
      provider: getCustody().name,
      providerRef: address,
      details: { network: "base-sepolia", address, note: "Amper-held deposit address (testnet)" },
    };
    if (existing) {
      const [row] = await db.update(depositInstructions).set(values).where(eq(depositInstructions.id, existing.id)).returning();
      return row;
    }
    const [row] = await db
      .insert(depositInstructions)
      .values({ userId, currency, ...values })
      .onConflictDoNothing()
      .returning();
    return row ?? existingFor(db, userId, currency);
  }

  const { ramp } = getProviders();
  const { providerRef, details } = await ramp.createDepositInstructions({
    customerId: user.providerCustomerId!,
    currency,
  });
  const [row] = await db
    .insert(depositInstructions)
    .values({ userId, currency, provider: ramp.name, providerRef, details })
    .onConflictDoNothing()
    .returning();
  // A concurrent request may have opened it first; return the stored one.
  return row ?? existingFor(db, userId, currency);
}

async function existingFor(db: DB, userId: string, currency: Currency) {
  const [row] = await db
    .select()
    .from(depositInstructions)
    .where(and(eq(depositInstructions.userId, userId), eq(depositInstructions.currency, currency)));
  return row;
}

const OPEN_ON_KYC: Currency[] = ["AED", "USD", "EUR", "USDC"];

/**
 * Every verified user gets bank details on all three fiat rails and a USDC
 * deposit address at once, so "Add money" never asks them to open accounts
 * one by one. Safe to call again.
 */
export async function openAllAccounts(db: DB, userId: string) {
  const user = await getUser(db, userId);
  if (!user || user.kycStatus !== "approved") return [];
  const opened = await Promise.all(OPEN_ON_KYC.map((c) => getOrCreateDepositInstructions(db, userId, c)));
  await ensureSolanaDepositWallet(db, userId);
  return opened;
}
