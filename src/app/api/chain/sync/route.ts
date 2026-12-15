import { getDb } from "@/db/client";
import { baseSepoliaClient } from "@/lib/chain";
import { handle } from "@/lib/http";
import { syncUsdcDeposits } from "@/services/chain";
import { confirmCryptoWithdrawals } from "@/services/withdrawals";

/**
 * Scan Base Sepolia for new USDC deposits and confirm sent withdrawals. The dashboard calls this every few
 * seconds while open; `npm run watch:deposits` does the same from a terminal.
 */
export async function POST() {
  return handle(() => syncOnce());
}

type SyncResult = Awaited<ReturnType<typeof runSync>>;
const inFlight = globalThis as unknown as { amperChainSync?: Promise<SyncResult> };

/**
 * One scan at a time per server. Extra callers (a second tab, a slow poll) wait for the scan
 * already running instead of starting their own, which used to pile up RPC calls and DB
 * connections until requests timed out.
 */
function syncOnce(): Promise<SyncResult> {
  inFlight.amperChainSync ??= runSync().finally(() => {
    inFlight.amperChainSync = undefined;
  });
  return inFlight.amperChainSync;
}

async function runSync() {
  const db = getDb();
  const chain = baseSepoliaClient();
  const deposits = await syncUsdcDeposits(db, chain);
  const { confirmed } = await confirmCryptoWithdrawals(db, chain);
  return { ...deposits, withdrawalsConfirmed: confirmed };
}
