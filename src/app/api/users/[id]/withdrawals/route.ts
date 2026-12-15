import { z } from "zod";
import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { toMinor } from "@/lib/money";
import { authorize } from "@/lib/privy";
import { createWithdrawal } from "@/services/withdrawals";

const amount = z.string().regex(/^\d+(\.\d+)?$/, "Enter an amount");
const body = z.discriminatedUnion("rail", [
  z.object({
    rail: z.literal("bank"),
    currency: z.enum(["AED", "USD", "EUR"]),
    amount,
    destination: z.record(z.string(), z.string()),
  }),
  z.object({ rail: z.literal("crypto"), currency: z.literal("USDC"), amount, destination: z.object({ address: z.string() }) }),
]);

/** Withdraw to a bank account (AED, USD, EUR) or USDC to an external wallet. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    await authorize(db, req, id);
    const input = body.parse(await req.json());
    return createWithdrawal(db, id, { ...input, amount: toMinor(input.amount, input.currency) } as Parameters<typeof createWithdrawal>[2]);
  });
}
