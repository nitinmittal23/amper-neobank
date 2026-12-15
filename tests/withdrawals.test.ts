import { describe, expect, it } from "vitest";
import { getBalances } from "@/services/balances";
import { handleEvent } from "@/services/events";
import { createUser } from "@/services/users";
import { confirmCryptoWithdrawals, createWithdrawal, getWithdrawal, type ReceiptReader } from "@/services/withdrawals";
import { testDb } from "./helpers";

async function funded() {
  const db = await testDb();
  const user = await createUser(db, { email: "w@example.com", name: "W" });
  const c = user.providerCustomerId!;
  await handleEvent(db, "due", { id: "kyc", type: "kyc.approved", data: { customerId: c } });
  await handleEvent(db, "due", { id: "d1", type: "deposit.fiat.completed", data: { customerId: c, currency: "AED", amount: "1000" } });
  await handleEvent(db, "chain", {
    id: "d2",
    type: "deposit.crypto.confirmed",
    data: { customerId: c, currency: "USDC", amount: "50", txHash: "0xdep" },
  });
  const bal = async (cur: string) => (await getBalances(db, user.id)).find((b) => b.currency === cur)!;
  return { db, user, bal };
}

const IBAN = "AE070331234567890123456";

describe("withdrawals", () => {
  it("holds a bank withdrawal, then debits when the bank confirms", async () => {
    const { db, user, bal } = await funded();
    const w = await createWithdrawal(db, user.id, {
      rail: "bank",
      currency: "AED",
      amount: 40_000n,
      destination: { accountName: "W", iban: IBAN },
    });
    expect(w.status).toBe("pending");
    expect((await bal("AED")).available).toBe("600.00");
    expect((await bal("AED")).ledger).toBe("1000.00");

    await handleEvent(db, "due", { id: "po1", type: "withdrawal.completed", data: { providerRef: w.providerRef! } });
    // A repeated webhook changes nothing.
    await handleEvent(db, "due", { id: "po1", type: "withdrawal.completed", data: { providerRef: w.providerRef! } });
    expect((await bal("AED")).ledger).toBe("600.00");
    expect((await bal("AED")).available).toBe("600.00");
    expect((await getWithdrawal(db, w.id)).status).toBe("completed");
  });

  it("releases the money when the bank rejects the payout", async () => {
    const { db, user, bal } = await funded();
    const w = await createWithdrawal(db, user.id, {
      rail: "bank",
      currency: "AED",
      amount: 10_000n,
      destination: { accountName: "W", iban: IBAN },
    });
    await handleEvent(db, "due", { id: "po2", type: "withdrawal.failed", data: { providerRef: w.providerRef!, reason: "closed_account" } });
    expect((await bal("AED")).available).toBe("1000.00");
    expect((await getWithdrawal(db, w.id)).failureReason).toBe("closed_account");
  });

  it("refuses more than the available balance and bad destinations", async () => {
    const { db, user } = await funded();
    await expect(
      createWithdrawal(db, user.id, { rail: "bank", currency: "AED", amount: 200_000n, destination: { accountName: "W", iban: IBAN } }),
    ).rejects.toThrow(/Insufficient/);
    await expect(
      createWithdrawal(db, user.id, { rail: "bank", currency: "AED", amount: 100n, destination: { accountName: "W", iban: "DE89370400440532013000" } }),
    ).rejects.toThrow(/UAE IBAN/);
    await expect(
      createWithdrawal(db, user.id, { rail: "crypto", currency: "USDC", amount: 1n, destination: { address: "0x123" } }),
    ).rejects.toThrow(/valid wallet/);
  });

  it("sends USDC from the custody wallet and debits once the chain confirms", async () => {
    const { db, user, bal } = await funded();
    // Local custody is simulated, so it confirms straight away.
    const w = await createWithdrawal(db, user.id, {
      rail: "crypto",
      currency: "USDC",
      amount: 20_000_000n,
      destination: { address: "0x4444444444444444444444444444444444444444" },
    });
    expect(w.status).toBe("completed");
    expect((await bal("USDC")).ledger).toBe("30.000000");
  });

  it("waits for confirmations, then fails a reverted transfer and frees the money", async () => {
    const { db, user, bal } = await funded();
    // Stand in for a real chain: a pending crypto withdrawal with a known hash.
    const { withdrawals } = await import("@/db/schema");
    const { placeHold, userAccount } = await import("@/lib/ledger");
    const [w] = await db
      .insert(withdrawals)
      .values({ userId: user.id, rail: "crypto", currency: "USDC", amount: 5_000_000n, destination: { address: "0x1" }, providerRef: "0xfeed" })
      .returning();
    await placeHold(db, { reference: `withdrawal:${w.id}`, account: userAccount(user.id, "USDC"), amount: 5_000_000n, currency: "USDC" });
    expect((await bal("USDC")).available).toBe("45.000000");

    const chain = (head: bigint, status: "success" | "reverted"): ReceiptReader => ({
      getBlockNumber: async () => head,
      getTransactionReceipt: async () => ({ status, blockNumber: 100n }),
    });
    expect((await confirmCryptoWithdrawals(db, chain(101n, "reverted"))).confirmed).toBe(0); // 1 confirmation only
    expect((await confirmCryptoWithdrawals(db, chain(105n, "reverted"))).confirmed).toBe(1);
    expect((await bal("USDC")).available).toBe("50.000000");
    expect((await getWithdrawal(db, w.id)).status).toBe("failed");
  });
});
