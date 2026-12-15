import { describe, expect, it } from "vitest";
import { getBalances, summarize } from "@/services/balances";
import { issueCard, simulatePurchase } from "@/services/cards";
import { handleEvent } from "@/services/events";
import { previewSpend } from "@/services/spend";
import { createUser } from "@/services/users";
import { testDb } from "./helpers";

async function funded() {
  const db = await testDb();
  const user = await createUser(db, { email: "b@example.com", name: "B" });
  const c = user.providerCustomerId!;
  await handleEvent(db, "due", { id: "kyc", type: "kyc.approved", data: { customerId: c } });
  await handleEvent(db, "due", { id: "usd", type: "deposit.fiat.completed", data: { customerId: c, currency: "USD", amount: "20" } });
  await handleEvent(db, "due", { id: "aed", type: "deposit.fiat.completed", data: { customerId: c, currency: "AED", amount: "36.73" } });
  await handleEvent(db, "chain", { id: "usdc", type: "deposit.crypto.confirmed", data: { customerId: c, currency: "USDC", amount: "15", txHash: "0x1" } });
  return { db, user };
}

describe("balance summary", () => {
  it("separates bank accounts from the crypto wallet and totals them in USD", async () => {
    const { db, user } = await funded();
    const rows = await getBalances(db, user.id);
    expect(rows.filter((r) => r.group === "bank").map((r) => r.currency)).toEqual(["USD", "EUR", "AED"]);
    expect(rows.filter((r) => r.group === "wallet").map((r) => r.currency)).toEqual(["USDC", "EURC"]);
    const s = summarize(rows);
    expect(s.bank).toBe("30.00"); // $20 + 36.73 AED ≈ $10.00
    expect(s.wallet).toBe("15.00");
    expect(s.total).toBe("45.00");
    expect(s.spendable).toBe("45.00");
    expect(s.held).toBe("0.00");
  });

  it("moves held card funds out of available but keeps them in the total", async () => {
    const { db, user } = await funded();
    const card = await issueCard(db, user.id);
    await simulatePurchase(db, { userId: user.id, cardId: card.id, amountCents: 2_500n, merchant: "Noon" });
    const s = summarize(await getBalances(db, user.id));
    expect(s.total).toBe("45.00");
    expect(s.held).toBe("25.00");
    expect(s.available).toBe("20.00");
    expect(s.spendable).toBe("20.00");
  });
});

describe("spend preview", () => {
  it("shows a purchase bigger than any one balance split across them in spend order", async () => {
    const { db, user } = await funded();
    const p = await previewSpend(db, user.id, user.spendOrder, 4_000n);
    expect(p.covered).toBe(true);
    expect(p.legs.map((l) => [l.currency, l.usdCents])).toEqual([
      ["USD", "2000"],
      ["USDC", "1500"],
      ["AED", "500"],
    ]);
    // The real purchase takes exactly what the preview showed.
    const card = await issueCard(db, user.id);
    const tx = await simulatePurchase(db, { userId: user.id, cardId: card.id, amountCents: 4_000n, merchant: "Noon" });
    expect(tx.legs).toEqual(p.legs);
  });

  it("reports when all balances together fall short", async () => {
    const { db, user } = await funded();
    const p = await previewSpend(db, user.id, user.spendOrder, 5_000n);
    expect(p.covered).toBe(false);
    expect(p.legs).toEqual([]);
  });
});
