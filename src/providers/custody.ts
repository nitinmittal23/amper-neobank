import { createHash } from "node:crypto";
import { getBase58Decoder } from "@solana/kit";
import { encodeFunctionData, erc20Abi, getAddress } from "viem";
import { baseSepolia } from "viem/chains";
import { BASE_SEPOLIA_USDC, baseSepoliaClient } from "@/lib/chain";
import { privy, privyEnabled } from "@/lib/privy-client";

/**
 * Where users' stablecoins are held. Each user gets a deposit wallet that
 * Amper owns, so only Amper can move funds out of it, the same way only
 * Amper (through Due) can move the money in a user's bank account.
 */
export type CustodyProvider = {
  name: string;
  createDepositWallet(userId: string): Promise<{ walletId: string; address: string }>;
  /** A second Amper-owned wallet, on Solana, for USDC deposits there. */
  createSolanaDepositWallet(userId: string): Promise<{ walletId: string; address: string }>;
  /**
   * Send USDC (minor units, 6 decimals) from a custody wallet on Base Sepolia.
   * `simulated` means nothing went on chain (local mode), so confirm at once.
   */
  sendUsdc(input: { walletId: string; to: string; amount: bigint; reference: string }): Promise<{ txHash: string; simulated: boolean }>;
  /** USDC actually held on chain at an address (real custody only). */
  onChainBalance?(address: string): Promise<bigint>;
};

const transferData = (to: string, amount: bigint) =>
  encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [getAddress(to), amount] });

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
  async createSolanaDepositWallet(userId) {
    const wallet = await privy()
      .wallets()
      .create({
        chain_type: "solana",
        display_name: `Amper Solana deposits ${userId}`,
        external_id: `amper-sol-deposit-${userId}`,
        idempotency_key: `amper-sol-deposit-${userId}`,
      });
    return { walletId: wallet.id, address: wallet.address };
  },
  async sendUsdc({ walletId, to, amount, reference }) {
    const res = await privy()
      .wallets()
      .ethereum()
      .sendTransaction(walletId, {
        caip2: `eip155:${baseSepolia.id}`,
        params: { transaction: { to: BASE_SEPOLIA_USDC, data: transferData(to, amount) } },
        // Privy pays the gas, so custody wallets never need ETH.
        sponsor: true,
        reference_id: reference,
      });
    return { txHash: res.hash, simulated: false };
  },
  async onChainBalance(address) {
    return baseSepoliaClient().readContract({
      address: BASE_SEPOLIA_USDC,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [getAddress(address)],
    });
  },
};

/** Local mode and tests: a stable fake address. Nobody holds its key, so never send real funds to it. */
const mockCustody: CustodyProvider = {
  name: "mock-custody",
  async createDepositWallet(userId) {
    const hex = createHash("sha256").update(`amper-deposit-${userId}`).digest("hex").slice(0, 40);
    return { walletId: `mock-${userId}`, address: getAddress(`0x${hex}`) };
  },
  async createSolanaDepositWallet(userId) {
    const bytes = createHash("sha256").update(`amper-sol-deposit-${userId}`).digest();
    return { walletId: `mock-sol-${userId}`, address: getBase58Decoder().decode(bytes) };
  },
  async sendUsdc({ reference }) {
    return { txHash: `0x${createHash("sha256").update(reference).digest("hex")}`, simulated: true };
  },
};

export function getCustody(): CustodyProvider {
  return privyEnabled() && process.env.CUSTODY_PROVIDER !== "mock" ? privyCustody : mockCustody;
}
