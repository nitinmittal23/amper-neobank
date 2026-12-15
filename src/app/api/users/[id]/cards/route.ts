import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { issueCard } from "@/services/cards";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => issueCard(getDb(), (await ctx.params).id));
}
