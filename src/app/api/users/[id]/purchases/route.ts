import { z } from "zod";
import { getDb } from "@/db/client";
import { handle, json } from "@/lib/http";
import { toMinor } from "@/lib/money";
import { authorize } from "@/lib/privy";
import { simulatePurchase } from "@/services/cards";

const body = z.object({ cardId: z.string().uuid(), amount: z.string(), merchant: z.string().min(1).max(25) });

/** Sandbox only: make a test purchase on the user's card. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (process.env.SANDBOX_ENABLED !== "true") return json({ error: "Sandbox actions are disabled" }, 403);
  return handle(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    await authorize(db, req, id);
    const { cardId, amount, merchant } = body.parse(await req.json());
    return simulatePurchase(db, { userId: id, cardId, merchant, amountCents: toMinor(amount, "USD") });
  });
}
