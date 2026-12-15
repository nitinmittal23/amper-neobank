import { createHash, randomUUID } from "node:crypto";
import { convertMinor, CURRENCIES } from "@/lib/money";
import type { RampProvider } from "../types";
import { mockRateE8 } from "./rates";

const digits = (seed: string, n: number) =>
  BigInt("0x" + createHash("sha256").update(seed).digest("hex")).toString().slice(0, n);

/** In-memory stand-in for Due. Returns fake but well-shaped data. */
export const mockDue: RampProvider = {
  name: "mock-due",

  async createCustomer() {
    return { customerId: `cus_${randomUUID()}` };
  },

  async createDepositInstructions({ customerId, currency }): Promise<{ providerRef: string; details: Record<string, string> }> {
    const providerRef = `va_${randomUUID()}`;
    if (CURRENCIES[currency].kind === "crypto") {
      const address = "0x" + createHash("sha256").update(customerId + currency).digest("hex").slice(0, 40);
      return { providerRef, details: { network: "base-sepolia", address, note: "Sandbox address, not real" } };
    }
    const account = digits(customerId + currency, 16);
    const details: Record<string, Record<string, string>> = {
      AED: { iban: `AE07 0331 ${account.slice(0, 4)} ${account.slice(4, 8)} ${account.slice(8, 12)} ${account.slice(12, 15)}`, bank: "Sandbox Bank UAE" },
      EUR: { iban: `LT12 1000 ${account.slice(0, 4)} ${account.slice(4, 8)} ${account.slice(8, 12)}`, bic: "SANDLT22" },
      USD: { accountNumber: account.slice(0, 12), routingNumber: "000000000", bank: "Sandbox Bank US" },
    };
    return { providerRef, details: { ...details[currency], note: "Sandbox details, not real" } };
  },

  async getQuote({ from, to, amount }) {
    const rateE8 = mockRateE8(from, to);
    return {
      id: `q_${randomUUID()}`,
      from,
      to,
      amountIn: amount,
      amountOut: convertMinor(amount, from, to, rateE8),
      rateE8,
      expiresAt: new Date(Date.now() + 2 * 60_000),
    };
  },

  async createPayout() {
    // Real Due confirms by webhook later; in sandbox the "Bank confirms" button does it.
    return { payoutId: `po_${randomUUID()}` };
  },
};
