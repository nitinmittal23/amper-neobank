import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { toMinor } from "@/lib/money";
import { authorize } from "@/lib/privy";
import { previewSpend } from "@/services/spend";
import { getUser } from "@/services/users";

/** GET ?amount=12.50 — which balances a card purchase of that many USD would draw from. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    await authorize(db, req, id);
    const user = await getUser(db, id);
    if (!user) throw new Error("User not found");
    const amount = new URL(req.url).searchParams.get("amount") ?? "0";
    return previewSpend(db, id, user.spendOrder, toMinor(amount, "USD"));
  });
}
