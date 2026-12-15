import { getDb } from "@/db/client";
import { baseSepoliaClient } from "@/lib/chain";
import { handle } from "@/lib/http";
import { syncUsdcDeposits } from "@/services/chain";

/**
 * Scan Base Sepolia for new USDC deposits. The dashboard calls this every few
 * seconds while open; `npm run watch:deposits` does the same from a terminal.
 */
export async function POST() {
  return handle(async () => syncUsdcDeposits(getDb(), baseSepoliaClient()));
}
