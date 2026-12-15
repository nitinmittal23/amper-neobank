import { and, eq } from "drizzle-orm";
import { depositInstructions, users } from "@/db/schema";
import type { DB } from "@/db/types";
import { ensureAccount, userAccount } from "@/lib/ledger";
import { CURRENCIES, CURRENCY_CODES, type Currency } from "@/lib/money";
import { getProviders } from "@/providers";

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

/** Issue bank details (fiat) or a deposit address (crypto). Requires approved KYC. */
export async function getOrCreateDepositInstructions(db: DB, userId: string, currency: Currency) {
  const user = await getUser(db, userId);
  if (!user) throw new Error("User not found");
  if (user.kycStatus !== "approved") throw new Error("Complete KYC before opening accounts");
  const existing = (await db.select().from(depositInstructions).where(eq(depositInstructions.userId, userId))).find(
    (d) => d.currency === currency,
  );
  if (existing) return existing;
  if (CURRENCIES[currency].kind === "crypto" && user.walletAddress) {
    // Stablecoins go straight to the user's own Privy wallet.
    const [row] = await db
      .insert(depositInstructions)
      .values({
        userId,
        currency,
        provider: "privy",
        providerRef: user.walletAddress,
        details: { network: "base-sepolia", address: user.walletAddress, note: "Your Privy wallet (testnet)" },
      })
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

const FIAT_RAILS: Currency[] = ["AED", "USD", "EUR"];

/**
 * Every verified user gets bank details for all three fiat rails at once, so
 * "Add money" never asks them to open accounts one by one. Safe to call again.
 */
export async function openAllBankAccounts(db: DB, userId: string) {
  const user = await getUser(db, userId);
  if (!user || user.kycStatus !== "approved") return [];
  return Promise.all(FIAT_RAILS.map((c) => getOrCreateDepositInstructions(db, userId, c)));
}
