import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { handle } from "@/lib/http";
import { authorize } from "@/lib/privy";
import { CURRENCY_CODES } from "@/lib/money";
import { normalizeSpendOrder } from "@/services/spend";

const body = z.object({ order: z.array(z.enum(CURRENCY_CODES)).min(1) });

/** Set which balances the card spends from, first to last. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    await authorize(db, req, id);
    const spendOrder = normalizeSpendOrder(body.parse(await req.json()).order);
    await db.update(users).set({ spendOrder }).where(eq(users.id, id));
    return { spendOrder };
  });
}
