/**
 * Poll Base Sepolia for USDC deposits and withdrawal confirmations every 10 seconds.
 * Usage: npm run watch:deposits   (reads DATABASE_URL from .env.local)
 */
import { getDb } from "@/db/client";
import { baseSepoliaClient } from "@/lib/chain";
import { syncUsdcDeposits } from "@/services/chain";
import { confirmCryptoWithdrawals } from "@/services/withdrawals";

const db = getDb();
const chain = baseSepoliaClient();

async function tick() {
  try {
    const { credited, scannedTo } = await syncUsdcDeposits(db, chain, Number.MAX_SAFE_INTEGER);
    const { confirmed } = await confirmCryptoWithdrawals(db, chain);
    console.log(`[${new Date().toISOString()}] scanned to block ${scannedTo}, credited ${credited}, withdrawals confirmed ${confirmed}`);
  } catch (err) {
    console.error("sync failed:", err);
  }
}

await tick();
setInterval(tick, 10_000);
