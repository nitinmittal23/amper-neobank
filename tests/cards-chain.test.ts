import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { getBalances } from "@/services/balances";
import { issueCard, settlePurchase, simulatePurchase, voidPurchase } from "@/services/cards";
import { syncUsdcDeposits, type ChainReader } from "@/services/chain";
import { previewSpend } from "@/services/spend";
import { handleEvent } from "@/services/events";
import { createUser, getUser } from "@/services/users";
import { testDb } from "./helpers";

const EMBEDDED = "0x2222222222222222222222222222222222222222";

async function setup() {
  const db = await testDb();
  const created = await createUser(db, { email: "c@example.com", name: "C", walletAddress: EMBEDDED });
  await handleEvent(db, "due", { id: "kyc", type: "kyc.approved", data: { customerId: created.providerCustomerId! } });
  const user = (await getUser(db, created.id))!;
  return { db, user, deposit: user.depositAddress! };
}

const usdc = async (db: Awaited<ReturnType<typeof testDb>>, userId: string) =>
  (await getBalances(db, userId)).find((b) => b.currency === "USDC")!;

function fakeChain(head: bigint, logs: { block: bigint; to: string; value: bigint; hash: string }[]): ChainReader {
  return {
    async getBlockNumber() {
      return head;
    },
    async getLogs({ fromBlock, toBlock, args }) {
      // Like the public Base Sepolia RPC: at most 200 blocks per call.
      if (toBlock - fromBlock + 1n > 200n) throw new Error("eth_getLogs is limited to a 200 range");
      const wanted = new Set(args.to.map((a: Address) => a.toLowerCase()));
      return logs
        .filter((l) => l.block >= fromBlock && l.block <= toBlock && wanted.has(l.to.toLowerCase()))
        .map((l, i) => ({
          args: { from: "0x9999999999999999999999999999999999999999" as Address, to: l.to as Address, value: l.value },
          transactionHash: l.hash as `0x${string}`,
          logIndex: i,
        }));
    },
  };
}

describe("onchain USDC deposits", () => {
  it("gives each verified user an Amper-owned deposit address", async () => {
    const { user, deposit } = await setup();
    expect(deposit).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(deposit.toLowerCase()).not.toBe(user.walletAddress!.toLowerCase());
  });

  it("credits confirmed transfers to the deposit address exactly once, and ignores the user's own wallet", async () => {
    const { db, user, deposit: WALLET } = await setup();
    const chain = fakeChain(10_000n, [
      { block: 9_990n, to: WALLET, value: 25_000_000n, hash: "0xaaa" },
      { block: 9_999n, to: WALLET, value: 5_000_000n, hash: "0xbbb" }, // not yet 2 confirmations
      { block: 9_991n, to: "0x3333333333333333333333333333333333333333", value: 1n, hash: "0xccc" },
      { block: 9_992n, to: EMBEDDED, value: 7_000_000n, hash: "0xddd" }, // user-controlled wallet: not ours
    ]);
    expect((await syncUsdcDeposits(db, chain)).credited).toBe(1);
    expect((await usdc(db, user.id)).available).toBe("25.000000");

    // Next run: the confirmed tail is picked up, nothing is credited twice.
    const later = fakeChain(10_005n, [
      { block: 9_990n, to: WALLET, value: 25_000_000n, hash: "0xaaa" },
      { block: 9_999n, to: WALLET, value: 5_000_000n, hash: "0xbbb" },
    ]);
    expect((await syncUsdcDeposits(db, later)).credited).toBe(1);
    expect((await usdc(db, user.id)).available).toBe("30.000000");
  });

  it("scans a bounded number of blocks per call and catches up over later calls", async () => {
    const { db, user, deposit: WALLET } = await setup();
    // Cursor at block 1,000, head 2,000 blocks ahead, deposit at 1,300. Each RPC call covers 200 blocks.
    await syncUsdcDeposits(db, fakeChain(1_002n, []));
    const chain = fakeChain(3_002n, [{ block: 1_300n, to: WALLET, value: 9_000_000n, hash: "0xeee" }]);
    const first = await syncUsdcDeposits(db, chain, 1);
    expect(first).toMatchObject({ credited: 0, scannedTo: 1_200n, caughtUp: false });
    const second = await syncUsdcDeposits(db, chain, 1);
    expect(second).toMatchObject({ credited: 1, scannedTo: 1_400n, caughtUp: false });
    expect((await syncUsdcDeposits(db, chain)).caughtUp).toBe(true);
    expect((await usdc(db, user.id)).available).toBe("9.000000");
  });
});

describe("card purchases", () => {
  it("holds on purchase, debits on settle, releases on void, declines when short", async () => {
    const { db, user } = await setup();
    await handleEvent(db, "chain", {
      id: "dep",
      type: "deposit.crypto.confirmed",
      data: { customerId: user.providerCustomerId!, currency: "USDC", amount: "40", txHash: "0x1" },
    });
    const card = await issueCard(db, user.id);

    const coffee = await simulatePurchase(db, { userId: user.id, cardId: card.id, amountCents: 1500n, merchant: "Coffee" });
    expect(coffee.status).toBe("pending");
    expect((await usdc(db, user.id)).available).toBe("25.000000");

    await settlePurchase(db, { userId: user.id, transactionId: coffee.id });
    expect((await usdc(db, user.id)).ledger).toBe("25.000000");

    const taxi = await simulatePurchase(db, { userId: user.id, cardId: card.id, amountCents: 2000n, merchant: "Taxi" });
    await voidPurchase(db, { userId: user.id, transactionId: taxi.id });
    expect((await usdc(db, user.id)).available).toBe("25.000000");

    const tv = await simulatePurchase(db, { userId: user.id, cardId: card.id, amountCents: 99_900n, merchant: "TV" });
    expect(tv.status).toBe("declined");
    expect(tv.declineReason).toBe("insufficient_funds");
  });

  it("splits a purchase across balances in the spend order, all or nothing", async () => {
    const { db, user } = await setup();
    await handleEvent(db, "due", {
      id: "d-usd",
      type: "deposit.fiat.completed",
      data: { customerId: user.providerCustomerId!, currency: "USD", amount: "100" },
    });
    await handleEvent(db, "chain", {
      id: "d-usdc",
      type: "deposit.crypto.confirmed",
      data: { customerId: user.providerCustomerId!, currency: "USDC", amount: "100", txHash: "0x2" },
    });
    const card = await issueCard(db, user.id);
    const bal = async (c: string) => (await getBalances(db, user.id)).find((b) => b.currency === c)!;

    // The preview shows the same split without locking anything.
    const order = ["USD", "USDC", "AED", "EUR", "EURC"] as const;
    const preview = await previewSpend(db, user.id, [...order], 15_000n);
    expect(preview).toMatchObject({ approved: true, shortCents: 0n, spendableCents: 20_000n });
    expect(preview.legs.map((l) => [l.currency, l.usdCents])).toEqual([["USD", 10_000n], ["USDC", 5_000n]]);
    expect((await previewSpend(db, user.id, [...order], 25_000n)).shortCents).toBe(5_000n);
    expect((await bal("USD")).available).toBe("100.00");

    // Default order is USD, then USDC: $150 takes $100 USD + 50 USDC.
    const tx = await simulatePurchase(db, { userId: user.id, cardId: card.id, amountCents: 15_000n, merchant: "Noon" });
    expect(tx.status).toBe("pending");
    expect(tx.legs).toEqual([
      { currency: "USD", amount: "100.00", usdCents: "10000" },
      { currency: "USDC", amount: "50.000000", usdCents: "5000" },
    ]);
    expect((await bal("USD")).available).toBe("0.00");
    expect((await bal("USDC")).available).toBe("50.000000");

    // Too big for everything left: declined, and nothing is locked.
    const big = await simulatePurchase(db, { userId: user.id, cardId: card.id, amountCents: 6_000n, merchant: "TV" });
    expect(big.status).toBe("declined");
    expect((await bal("USDC")).available).toBe("50.000000");

    await settlePurchase(db, { userId: user.id, transactionId: tx.id });
    expect((await bal("USD")).ledger).toBe("0.00");
    expect((await bal("USDC")).ledger).toBe("50.000000");
  });

  it("converts a foreign balance at purchase time when it comes first", async () => {
    const { db, user } = await setup();
    await handleEvent(db, "due", {
      id: "d-aed",
      type: "deposit.fiat.completed",
      data: { customerId: user.providerCustomerId!, currency: "AED", amount: "367.25" },
    });
    const card = await issueCard(db, user.id);
    const tx = await simulatePurchase(db, { userId: user.id, cardId: card.id, amountCents: 5_000n, merchant: "Careem" });
    expect(tx.legs).toHaveLength(1);
    expect(tx.legs![0].currency).toBe("AED");
    await settlePurchase(db, { userId: user.id, transactionId: tx.id });
    const aed = (await getBalances(db, user.id)).find((b) => b.currency === "AED")!;
    // $50 at 3.6725 AED per dollar is 183.63 AED (rounded up), leaving 183.62.
    expect(aed.ledger).toBe("183.62");
  });
});
