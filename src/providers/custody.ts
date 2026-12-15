import { createHash } from "node:crypto";
import { getAddress } from "viem";
import { privy, privyEnabled } from "@/lib/privy-client";

/**
 * Where users' stablecoins are held. Each user gets a deposit wallet that
 * Amper owns, so only Amper can move funds out of it, the same way only
 * Amper (through Due) can move the money in a user's bank account.
 */
export type CustodyProvider = {
  name: string;
  createDepositWallet(userId: string): Promise<{ walletId: string; address: string }>;
};

/** Privy server wallet with no user owner: controlled by our app secret only. */
const privyCustody: CustodyProvider = {
  name: "privy-server-wallet",
  async createDepositWallet(userId) {
    const wallet = await privy()
      .wallets()
      .create({
        chain_type: "ethereum",
        display_name: `Amper deposits ${userId}`,
        external_id: `amper-deposit-${userId}`,
        idempotency_key: `amper-deposit-${userId}`,
      });
    return { walletId: wallet.id, address: getAddress(wallet.address) };
  },
};

/** Local mode and tests: a stable fake address. Nobody holds its key, so never send real funds to it. */
const mockCustody: CustodyProvider = {
  name: "mock-custody",
  async createDepositWallet(userId) {
    const hex = createHash("sha256").update(`amper-deposit-${userId}`).digest("hex").slice(0, 40);
    return { walletId: `mock-${userId}`, address: getAddress(`0x${hex}`) };
  },
};

export function getCustody(): CustodyProvider {
  return privyEnabled() && process.env.CUSTODY_PROVIDER !== "mock" ? privyCustody : mockCustody;
}
