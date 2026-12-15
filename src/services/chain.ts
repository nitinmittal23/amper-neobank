import { eq, isNotNull } from "drizzle-orm";
import { getAddress, type Address } from "viem";
import { chainCursors, users } from "@/db/schema";
import type { DB } from "@/db/types";
import { BASE_SEPOLIA_USDC, CONFIRMATIONS, TRANSFER_EVENT } from "@/lib/chain";
import { fromMinor } from "@/lib/money";
import { handleEvent } from "./events";

const CURSOR_ID = "base-sepolia:usdc";
/** Public RPCs cap log ranges; stay well under. */
const MAX_RANGE = 1_000n;
/** On first run, look back about an hour (Base makes a block every 2 seconds). */
const FIRST_RUN_LOOKBACK = 1_800n;

/** The subset of a viem public client the watcher needs, so tests can fake it. */
export type ChainReader = {
  getBlockNumber(): Promise<bigint>;
  getLogs(args: {
    address: Address;
    event: typeof TRANSFER_EVENT;
    args: { to: Address[] };
    fromBlock: bigint;
    toBlock: bigint;
  }): Promise<
    { args: { from?: Address; to?: Address; value?: bigint }; transactionHash: `0x${string}` | null; logIndex: number | null }[]
  >;
};

/**
 * Scan confirmed blocks for USDC sent to any user's Amper deposit wallet and credit the
 * ledger. Each transfer is credited once, keyed by tx hash and log index, so
 * running this twice (or from two places) is safe.
 */
export async function syncUsdcDeposits(db: DB, chain: ChainReader) {
  const head = (await chain.getBlockNumber()) - CONFIRMATIONS;
  const [cursor] = await db.select().from(chainCursors).where(eq(chainCursors.id, CURSOR_ID));
  let from = cursor ? cursor.lastBlock + 1n : head - FIRST_RUN_LOOKBACK;
  if (from > head) return { credited: 0, scannedTo: cursor?.lastBlock ?? head };

  const wallets = await db
    .select({ depositAddress: users.depositAddress, customerId: users.providerCustomerId })
    .from(users)
    .where(isNotNull(users.depositAddress));
  const byAddress = new Map(wallets.map((w) => [w.depositAddress!.toLowerCase(), w.customerId!]));
  const addresses = [...byAddress.keys()].map((a) => getAddress(a));

  let credited = 0;
  while (from <= head) {
    const to = from + MAX_RANGE - 1n < head ? from + MAX_RANGE - 1n : head;
    if (addresses.length) {
      const logs = await chain.getLogs({
        address: BASE_SEPOLIA_USDC,
        event: TRANSFER_EVENT,
        args: { to: addresses },
        fromBlock: from,
        toBlock: to,
      });
      for (const log of logs) {
        const customerId = log.args.to && byAddress.get(log.args.to.toLowerCase());
        if (!customerId || !log.args.value || !log.transactionHash) continue;
        const result = await handleEvent(db, "chain", {
          id: `${log.transactionHash}:${log.logIndex}`,
          type: "deposit.crypto.confirmed",
          data: {
            customerId,
            currency: "USDC",
            amount: fromMinor(log.args.value, "USDC"),
            txHash: log.transactionHash,
            from: log.args.from,
          },
        });
        if (result.status === "processed") credited++;
      }
    }
    await db
      .insert(chainCursors)
      .values({ id: CURSOR_ID, lastBlock: to })
      .onConflictDoUpdate({ target: chainCursors.id, set: { lastBlock: to, updatedAt: new Date() } });
    from = to + 1n;
  }
  return { credited, scannedTo: head };
}
