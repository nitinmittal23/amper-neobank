import { eq, isNotNull } from "drizzle-orm";
import { chainCursors, users } from "@/db/schema";
import type { DB } from "@/db/types";
import { fromMinor } from "@/lib/money";
import { type SolanaReader, usdcTokenAccount } from "@/lib/solana";
import { handleEvent } from "./events";

const cursorId = (owner: string) => `solana-devnet:usdc:${owner}`;

/**
 * Credit USDC sent to users' Amper Solana wallets. Solana has no cheap "all transfers to
 * these addresses" query like EVM logs, so we walk each user's USDC token account history
 * since the last signature we saw. Each transaction is credited once (keyed by signature),
 * so running this twice, or from two places, is safe. Uses finalized blocks only.
 */
export async function syncSolanaDeposits(db: DB, chain: SolanaReader) {
  const wallets = await db
    .select({ address: users.solanaDepositAddress, customerId: users.providerCustomerId })
    .from(users)
    .where(isNotNull(users.solanaDepositAddress));

  let credited = 0;
  for (const w of wallets) {
    const owner = w.address!;
    const [cursor] = await db.select().from(chainCursors).where(eq(chainCursors.id, cursorId(owner)));
    const ata = String(await usdcTokenAccount(owner));
    const sigs = await chain.signaturesFor(ata, cursor?.lastSignature ?? undefined);
    if (!sigs.length) continue;
    // Oldest first, so the cursor only moves past what's been credited.
    for (const s of [...sigs].reverse()) {
      if (s.failed) continue;
      const got = await chain.usdcReceived(s.signature, owner);
      if (!got) continue;
      const result = await handleEvent(db, "chain", {
        id: `solana:${s.signature}`,
        type: "deposit.crypto.confirmed",
        data: {
          customerId: w.customerId!,
          currency: "USDC",
          amount: fromMinor(got.amount, "USDC"),
          txHash: s.signature,
          from: got.from,
          network: "solana",
        },
      });
      if (result.status === "processed") credited++;
    }
    const newest = sigs[0].signature;
    await db
      .insert(chainCursors)
      .values({ id: cursorId(owner), lastBlock: 0n, lastSignature: newest })
      .onConflictDoUpdate({ target: chainCursors.id, set: { lastSignature: newest, updatedAt: new Date() } });
  }
  return { credited };
}
