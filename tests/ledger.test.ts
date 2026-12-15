import { describe, expect, it } from "vitest";
import { getBalance, InsufficientFundsError, LedgerError, placeHold, postEntry, releaseHold, settleHold } from "@/lib/ledger";
import { testDb } from "./helpers";

const deposit = (key: string, amount: bigint) => ({
  idempotencyKey: key,
  kind: "test",
  lines: [
    { account: "system:clearing:USD", amount: -amount, currency: "USD" as const },
    { account: "user:u1:USD", amount, currency: "USD" as const },
  ],
});

describe("ledger", () => {
  it("rejects entries that do not balance", async () => {
    const db = await testDb();
    await expect(
      postEntry(db, {
        idempotencyKey: "bad",
        kind: "test",
        lines: [
          { account: "system:x:USD", amount: -100n, currency: "USD" },
          { account: "user:u1:USD", amount: 99n, currency: "USD" },
        ],
      }),
    ).rejects.toThrow(LedgerError);
  });

  it("posts each idempotency key once", async () => {
    const db = await testDb();
    const first = await postEntry(db, deposit("dep-1", 1000n));
    const second = await postEntry(db, deposit("dep-1", 1000n));
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect((await getBalance(db, "user:u1:USD")).ledger).toBe(1000n);
  });

  it("never lets a user account go negative", async () => {
    const db = await testDb();
    await postEntry(db, deposit("dep-1", 500n));
    await expect(
      postEntry(db, {
        idempotencyKey: "overdraw",
        kind: "test",
        lines: [
          { account: "user:u1:USD", amount: -600n, currency: "USD" },
          { account: "system:out:USD", amount: 600n, currency: "USD" },
        ],
      }),
    ).rejects.toThrow(InsufficientFundsError);
    expect((await getBalance(db, "user:u1:USD")).ledger).toBe(500n);
  });

  it("holds reduce available balance until settled or released", async () => {
    const db = await testDb();
    await postEntry(db, deposit("dep-1", 1000n));
    await placeHold(db, { reference: "h1", account: "user:u1:USD", amount: 400n, currency: "USD" });
    expect(await getBalance(db, "user:u1:USD")).toEqual({ ledger: 1000n, held: 400n, available: 600n });

    await expect(
      placeHold(db, { reference: "h2", account: "user:u1:USD", amount: 700n, currency: "USD" }),
    ).rejects.toThrow(InsufficientFundsError);

    await settleHold(db, "h1", {
      idempotencyKey: "settle-h1",
      kind: "test",
      lines: [
        { account: "user:u1:USD", amount: -350n, currency: "USD" },
        { account: "system:out:USD", amount: 350n, currency: "USD" },
      ],
    });
    expect(await getBalance(db, "user:u1:USD")).toEqual({ ledger: 650n, held: 0n, available: 650n });

    await placeHold(db, { reference: "h3", account: "user:u1:USD", amount: 650n, currency: "USD" });
    await releaseHold(db, "h3");
    expect((await getBalance(db, "user:u1:USD")).available).toBe(650n);
  });
});
