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
  return handle(async () => {
    const db = getDb();
    const chain = baseSepoliaClient();
    const deposits = await syncUsdcDeposits(db, chain);
    const { confirmed } = await confirmCryptoWithdrawals(db, chain);
    return { ...deposits, withdrawalsConfirmed: confirmed };
  });
}
