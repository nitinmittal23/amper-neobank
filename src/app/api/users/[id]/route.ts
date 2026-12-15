import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { depositInstructions } from "@/db/schema";
import { handle } from "@/lib/http";
import { authorize } from "@/lib/privy";
import { listActivity } from "@/services/activity";
import { getBalances, summarize } from "@/services/balances";
import { listCards, listCardTransactions } from "@/services/cards";
import { getUser, openAllAccounts } from "@/services/users";
import { listWithdrawals } from "@/services/withdrawals";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    await authorize(db, req, id);
    await openAllAccounts(db, id); // backfills users verified before this existed
    const user = await getUser(db, id);
    if (!user) throw new Error("User not found");
    const balances = await getBalances(db, id);
    return {
      user,
      balances,
      summary: summarize(balances),
      depositInstructions: await db.select().from(depositInstructions).where(eq(depositInstructions.userId, id)),
      cards: await listCards(db, id),
      cardTransactions: await listCardTransactions(db, id),
      activity: await listActivity(db, id),
      withdrawals: await listWithdrawals(db, id),
    };
  });
}
