import { z } from "zod";
import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { CURRENCY_CODES } from "@/lib/money";
import { getOrCreateDepositInstructions } from "@/services/users";

const body = z.object({ currency: z.enum(CURRENCY_CODES) });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const { currency } = body.parse(await req.json());
    return getOrCreateDepositInstructions(getDb(), id, currency);
  });
}
