import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { authorize } from "@/lib/privy";
import { fromMinor, toMinor } from "@/lib/money";
import { getUser } from "@/services/users";
import { normalizeSpendOrder, previewSpend } from "@/services/spend";

/**
 * How a card purchase of `?amount=` USD would be paid from the user's balances,
 * in their spend order, without placing any holds. Same walk the card
 * authorization uses, so what you see is what the card will do.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    await authorize(db, req, id);
    const user = await getUser(db, id);
    if (!user) throw new Error("User not found");
    const raw = new URL(req.url).searchParams.get("amount") ?? "0";
    const cents = toMinor(raw, "USD");
    const order = normalizeSpendOrder(user.spendOrder);
    const p = await previewSpend(db, id, order, cents);
    return {
      approved: p.approved,
      amount: fromMinor(cents, "USD"),
      short: fromMinor(p.shortCents, "USD"),
      spendable: fromMinor(p.spendableCents, "USD"),
      legs: p.legs.map((l) => ({ currency: l.currency, amount: fromMinor(l.amount, l.currency), usd: fromMinor(l.usdCents, "USD") })),
    };
  });
}
