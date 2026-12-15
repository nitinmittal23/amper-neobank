import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { depositInstructions } from "@/db/schema";
import { handle } from "@/lib/http";
import { authorize } from "@/lib/privy";
import { listActivity } from "@/services/activity";
import { getBalances } from "@/services/balances";
import { listCards, listCardTransactions } from "@/services/cards";
import { getUser, openAllBankAccounts } from "@/services/users";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    await authorize(db, req, id);
    const user = await getUser(db, id);
    if (!user) throw new Error("User not found");
    await openAllBankAccounts(db, id); // backfills users verified before this existed
    return {
      user,
      balances: await getBalances(db, id),
      depositInstructions: await db.select().from(depositInstructions).where(eq(depositInstructions.userId, id)),
      cards: await listCards(db, id),
      cardTransactions: await listCardTransactions(db, id),
      activity: await listActivity(db, id),
    };
  });
}
