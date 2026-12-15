import { z } from "zod";
import { getDb } from "@/db/client";
import { handle, json } from "@/lib/http";
import { authorize } from "@/lib/privy";
import { settlePurchase, voidPurchase } from "@/services/cards";

const body = z.object({ action: z.enum(["settle", "void"]) });

/** Sandbox only: the merchant captures (settle) or cancels (void) a pending purchase. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; txId: string }> }) {
  if (process.env.SANDBOX_ENABLED !== "true") return json({ error: "Sandbox actions are disabled" }, 403);
  return handle(async () => {
    const { id, txId } = await ctx.params;
    const db = getDb();
    await authorize(db, req, id);
    const { action } = body.parse(await req.json());
    const input = { userId: id, transactionId: txId };
    return action === "settle" ? settlePurchase(db, input) : voidPurchase(db, input);
  });
}
