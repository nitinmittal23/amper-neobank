import { describe, expect, it } from "vitest";
import type { SolanaReader } from "@/lib/solana";
import { usdcTokenAccount } from "@/lib/solana";
import { getBalances } from "@/services/balances";
import { handleEvent } from "@/services/events";
import { syncSolanaDeposits } from "@/services/solana";
import { createUser, getUser } from "@/services/users";
import { testDb } from "./helpers";

async function setup() {
  const db = await testDb();
  const created = await createUser(db, { email: "s@example.com", name: "S", walletAddress: "0x2222222222222222222222222222222222222222" });
  await handleEvent(db, "due", { id: "kyc", type: "kyc.approved", data: { customerId: created.providerCustomerId! } });
  const user = (await getUser(db, created.id))!;
  return { db, user };
}

/** Fake devnet: a list of transactions per token account, newest first. */
function fakeSolana(history: Record<string, { signature: string; to: string; amount: bigint; failed?: boolean }[]>): SolanaReader {
  const all = Object.values(history).flat();
  return {
    async signaturesFor(account, until) {
      const list = history[account] ?? [];
      const stop = until ? list.findIndex((t) => t.signature === until) : -1;
      return (stop === -1 ? list : list.slice(0, stop)).map((t) => ({ signature: t.signature, failed: !!t.failed }));
    },
    async usdcReceived(sig, owner) {
      const t = all.find((x) => x.signature === sig);
      return t && t.to === owner ? { amount: t.amount, from: "Sender111111111111111111111111111111111111" } : null;
    },
  };
}

const usdc = async (db: Awaited<ReturnType<typeof testDb>>, userId: string) =>
  (await getBalances(db, userId)).find((b) => b.currency === "USDC")!;

describe("USDC deposits on Solana", () => {
  it("gives each verified user an Amper-owned Solana address next to the Base one", async () => {
    const { user } = await setup();
    expect(user.solanaDepositAddress).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    expect(user.depositAddress).toMatch(/^0x/);
  });

  it("credits finalized USDC once, into the same USDC balance as Base, and skips failed transactions", async () => {
    const { db, user } = await setup();
    const owner = user.solanaDepositAddress!;
    const ata = String(await usdcTokenAccount(owner));
    const history = { [ata]: [{ signature: "sigB", to: owner, amount: 5_000_000n }, { signature: "sigBad", to: owner, amount: 9n, failed: true }, { signature: "sigA", to: owner, amount: 20_000_000n }] };

    expect((await syncSolanaDeposits(db, fakeSolana(history))).credited).toBe(2);
    expect((await usdc(db, user.id)).available).toBe("25.000000");

    // Nothing new: nothing credited twice.
    expect((await syncSolanaDeposits(db, fakeSolana(history))).credited).toBe(0);

    // A Base deposit lands in the same balance.
    await handleEvent(db, "chain", { id: "base-1", type: "deposit.crypto.confirmed", data: { customerId: user.providerCustomerId!, currency: "USDC", amount: "1", txHash: "0xabc" } });
    history[ata].unshift({ signature: "sigC", to: owner, amount: 2_500_000n });
    expect((await syncSolanaDeposits(db, fakeSolana(history))).credited).toBe(1);
    expect((await usdc(db, user.id)).available).toBe("28.500000");
  });
});
