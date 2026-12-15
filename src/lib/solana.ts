import { address, createSolanaRpc, signature as toSignature, type Address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";

/** Circle's USDC mint on Solana devnet (free test USDC from faucet.circle.com). */
export const SOLANA_DEVNET_USDC = address("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
export const SOLANA_RPC_URL = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
export const SOLANA_EXPLORER = "https://explorer.solana.com";

/** USDC sits in the owner's associated token account, not at the wallet address itself. */
export async function usdcTokenAccount(owner: string) {
  const [ata] = await findAssociatedTokenPda({ owner: address(owner), mint: SOLANA_DEVNET_USDC, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  return ata;
}

/** What the deposit watcher needs from Solana, so tests can fake it. */
export type SolanaReader = {
  /** Finalized signatures touching `account`, newest first, stopping before `until`. */
  signaturesFor(account: string, until?: string): Promise<{ signature: string; failed: boolean }[]>;
  /** How much USDC (minor units) `owner` gained in this transaction, and who sent it. */
  usdcReceived(signature: string, owner: string): Promise<{ amount: bigint; from?: string } | null>;
};

export function solanaDevnetReader(): SolanaReader {
  const rpc = createSolanaRpc(SOLANA_RPC_URL);
  const mint = String(SOLANA_DEVNET_USDC);
  return {
    async signaturesFor(account, until) {
      const res = await rpc
        .getSignaturesForAddress(account as Address, {
          commitment: "finalized",
          limit: 50,
          ...(until ? { until: toSignature(until) } : {}),
        })
        .send();
      return res.map((r) => ({ signature: String(r.signature), failed: r.err !== null }));
    },
    async usdcReceived(sig, owner) {
      const tx = await rpc
        .getTransaction(toSignature(sig), { commitment: "finalized", maxSupportedTransactionVersion: 0, encoding: "json" })
        .send();
      if (!tx?.meta || tx.meta.err) return null;
      const amountOf = (list: typeof tx.meta.preTokenBalances, who: string) =>
        (list ?? [])
          .filter((b) => b.mint === mint && b.owner === who)
          .reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
      const gained = amountOf(tx.meta.postTokenBalances, owner) - amountOf(tx.meta.preTokenBalances, owner);
      if (gained <= 0n) return null;
      // The sender is whoever's USDC balance went down in the same transaction.
      const sender = (tx.meta.preTokenBalances ?? []).find(
        (b) => b.mint === mint && b.owner && b.owner !== owner && amountOf(tx.meta!.postTokenBalances, b.owner) < BigInt(b.uiTokenAmount.amount),
      )?.owner;
      return { amount: gained, from: sender ? String(sender) : undefined };
    },
  };
}
