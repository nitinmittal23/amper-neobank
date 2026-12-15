import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { authorize } from "@/lib/privy";
import { issueCard } from "@/services/cards";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    await authorize(db, req, id);
    return issueCard(db, id);
  });
}
