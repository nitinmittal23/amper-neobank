import { describe, expect, it } from "vitest";
import { issueCard } from "@/services/cards";
import { convert } from "@/services/convert";
import { getBalances } from "@/services/balances";
import { handleEvent } from "@/services/events";
import { createUser, getOrCreateDepositInstructions } from "@/services/users";
import { depositInstructions } from "@/db/schema";
import { testDb } from "./helpers";

async function approvedUser() {
  const db = await testDb();
  const user = await createUser(db, { email: "gojo@example.com", name: "Test User" });
  await handleEvent(db, "due", { id: "evt_kyc", type: "kyc.approved", data: { customerId: user.providerCustomerId! } });
  return { db, user };
}

const balance = async (db: Awaited<ReturnType<typeof testDb>>, userId: string, currency: string) =>
  (await getBalances(db, userId)).find((b) => b.currency === currency)!;

describe("core flows", () => {
  it("blocks accounts until KYC is approved", async () => {
    const db = await testDb();
    const user = await createUser(db, { email: "new@example.com", name: "New" });
    await expect(getOrCreateDepositInstructions(db, user.id, "AED")).rejects.toThrow(/KYC/);
  });

  it("opens AED, USD and EUR bank details and a USDC address as soon as KYC is approved, once each", async () => {
    const { db, user } = await approvedUser();
    await Promise.all([1, 2, 3].map(() => getOrCreateDepositInstructions(db, user.id, "AED")));
    const rows = await db.select().from(depositInstructions);
    expect(rows.filter((r) => r.userId === user.id).map((r) => r.currency).sort()).toEqual(["AED", "EUR", "USD", "USDC"]);
  });

  it("issues AED bank details and a USDC address", async () => {
    const { db, user } = await approvedUser();
    const aed = await getOrCreateDepositInstructions(db, user.id, "AED");
    const usdc = await getOrCreateDepositInstructions(db, user.id, "USDC");
    expect(aed.details).toHaveProperty("iban");
    expect(usdc.details).toHaveProperty("address");
  });

  it("sends stablecoin deposits to an Amper-owned address, never the user's own Privy wallet", async () => {
    const db = await testDb();
    const user = await createUser(db, {
      email: "wallet@example.com",
      name: "Wallet",
      privyUserId: "did:privy:test",
      walletAddress: "0x1111111111111111111111111111111111111111",
    });
    await handleEvent(db, "due", { id: "evt_kyc_w", type: "kyc.approved", data: { customerId: user.providerCustomerId! } });
    const usdc = await getOrCreateDepositInstructions(db, user.id, "USDC");
    expect(usdc.provider).toBe("mock-custody");
    expect((usdc.details as { address: string }).address).not.toBe("0x1111111111111111111111111111111111111111");
  });

  it("credits a bank deposit once even if the webhook repeats", async () => {
    const { db, user } = await approvedUser();
    const event = {
      id: "evt_dep_1",
      type: "deposit.fiat.completed" as const,
      data: { customerId: user.providerCustomerId!, currency: "AED" as const, amount: "500.00" },
    };
    expect(await handleEvent(db, "due", event)).toEqual({ status: "processed" });
    expect(await handleEvent(db, "due", event)).toEqual({ status: "duplicate" });
    expect((await balance(db, user.id, "AED")).available).toBe("500.00");
  });

  it("converts AED to USDC and back", async () => {
    const { db, user } = await approvedUser();
    await handleEvent(db, "due", {
      id: "evt_dep",
      type: "deposit.fiat.completed",
      data: { customerId: user.providerCustomerId!, currency: "AED", amount: "367.25" },
    });
    await convert(db, { userId: user.id, from: "AED", to: "USDC", amount: 36725n });
    expect((await balance(db, user.id, "AED")).available).toBe("0.00");
    const usdc = Number((await balance(db, user.id, "USDC")).available);
    expect(usdc).toBeCloseTo(100, 1);

    await expect(convert(db, { userId: user.id, from: "AED", to: "USDC", amount: 1n })).rejects.toThrow(/Insufficient/);
  });

  it("approves card spend against USDC and declines when short", async () => {
    const { db, user } = await approvedUser();
    await handleEvent(db, "chain", {
      id: "evt_crypto",
      type: "deposit.crypto.confirmed",
      data: { customerId: user.providerCustomerId!, currency: "USDC", amount: "50", txHash: "0xabc" },
    });
    const card = await issueCard(db, user.id);
    const auth = (authId: string, cents: string) =>
      handleEvent(db, "lithic", {
        id: `evt_${authId}`,
        type: "card.authorization",
        data: { providerCardId: card.providerCardId, authId, amountCents: cents },
      });

    expect(await auth("a1", "3000")).toEqual({ status: "approved" });
    expect((await balance(db, user.id, "USDC")).available).toBe("20.000000");
    expect(await auth("a2", "2500")).toEqual({ status: "declined", reason: "insufficient_funds" });

    await handleEvent(db, "lithic", {
      id: "evt_clear_a1",
      type: "card.clearing",
      data: { providerCardId: card.providerCardId, authId: "a1", amountCents: "2800" },
    });
    const after = await balance(db, user.id, "USDC");
    expect(after.ledger).toBe("22.000000");
    expect(after.available).toBe("22.000000");

    expect(await auth("a3", "1000")).toEqual({ status: "approved" });
    await handleEvent(db, "lithic", {
      id: "evt_rev_a3",
      type: "card.reversal",
      data: { providerCardId: card.providerCardId, authId: "a3" },
    });
    expect((await balance(db, user.id, "USDC")).available).toBe("22.000000");
  });
});
