import { z } from "zod";
import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { authorize } from "@/lib/privy";
import { CURRENCY_CODES, toMinor } from "@/lib/money";
import { convert } from "@/services/convert";

const body = z.object({ from: z.enum(CURRENCY_CODES), to: z.enum(CURRENCY_CODES), amount: z.string() });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const { from, to, amount } = body.parse(await req.json());
    const db = getDb();
    await authorize(db, req, id);
    return convert(db, { userId: id, from, to, amount: toMinor(amount, from) });
  });
}
