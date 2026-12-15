import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { getBalances } from "@/services/balances";
import { issueCard, settlePurchase, simulatePurchase, voidPurchase } from "@/services/cards";
import { syncUsdcDeposits, type ChainReader } from "@/services/chain";
import { handleEvent } from "@/services/events";
import { createUser } from "@/services/users";
import { testDb } from "./helpers";

const WALLET = "0x2222222222222222222222222222222222222222";

async function setup() {
  const db = await testDb();
  const user = await createUser(db, { email: "c@example.com", name: "C", walletAddress: WALLET });
  await handleEvent(db, "due", { id: "kyc", type: "kyc.approved", data: { customerId: user.providerCustomerId! } });
  return { db, user };
}

const usdc = async (db: Awaited<ReturnType<typeof testDb>>, userId: string) =>
  (await getBalances(db, userId)).find((b) => b.currency === "USDC")!;

function fakeChain(head: bigint, logs: { block: bigint; to: string; value: bigint; hash: string }[]): ChainReader {
  return {
    async getBlockNumber() {
      return head;
    },
    async getLogs({ fromBlock, toBlock, args }) {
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
  it("credits confirmed transfers to a user's wallet exactly once", async () => {
    const { db, user } = await setup();
    const chain = fakeChain(10_000n, [
      { block: 9_990n, to: WALLET, value: 25_000_000n, hash: "0xaaa" },
      { block: 9_999n, to: WALLET, value: 5_000_000n, hash: "0xbbb" }, // not yet 2 confirmations
      { block: 9_991n, to: "0x3333333333333333333333333333333333333333", value: 1n, hash: "0xccc" },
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
});
