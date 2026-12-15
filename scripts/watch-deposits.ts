/**
 * Poll Base Sepolia for USDC deposits and withdrawal confirmations every 10 seconds.
 * Usage: npm run watch:deposits   (reads DATABASE_URL from .env.local)
 */
import { getDb } from "@/db/client";
import { baseSepoliaClient } from "@/lib/chain";
import { syncUsdcDeposits } from "@/services/chain";
import { solanaDevnetReader } from "@/lib/solana";
import { syncSolanaDeposits } from "@/services/solana";
import { confirmCryptoWithdrawals } from "@/services/withdrawals";

const db = getDb();
const chain = baseSepoliaClient();

async function tick() {
  try {
    const { credited, scannedTo } = await syncUsdcDeposits(db, chain, Number.MAX_SAFE_INTEGER);
    const solana = await syncSolanaDeposits(db, solanaDevnetReader());
    if (solana.credited) console.log(`credited ${solana.credited} Solana USDC deposit(s)`);
    const { confirmed } = await confirmCryptoWithdrawals(db, chain);
    console.log(`[${new Date().toISOString()}] scanned to block ${scannedTo}, credited ${credited}, withdrawals confirmed ${confirmed}`);
  } catch (err) {
    console.error("sync failed:", err);
  }
}

await tick();
setInterval(tick, 10_000);
