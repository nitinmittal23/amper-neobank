import { createPublicClient, http, parseAbiItem } from "viem";
import { baseSepolia } from "viem/chains";

/** Circle's test USDC on Base Sepolia (6 decimals, same as our USDC ledger units). */
export const BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;
export const TRANSFER_EVENT = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
export const CONFIRMATIONS = 2n;
export const EXPLORER = "https://sepolia.basescan.org";

export function baseSepoliaClient() {
  return createPublicClient({
    chain: baseSepolia,
    transport: http(process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org"),
  });
}
