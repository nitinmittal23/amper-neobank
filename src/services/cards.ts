import { eq } from "drizzle-orm";
import { cards } from "@/db/schema";
import type { DB } from "@/db/types";
import { getProviders } from "@/providers";
import { getUser } from "./users";

export async function issueCard(db: DB, userId: string) {
  const user = await getUser(db, userId);
  if (!user) throw new Error("User not found");
  if (user.kycStatus !== "approved") throw new Error("Complete KYC before issuing a card");
  const { cards: issuer } = getProviders();
  const { providerCardId, last4 } = await issuer.createCard({ userId });
  const [card] = await db.insert(cards).values({ userId, provider: issuer.name, providerCardId, last4 }).returning();
  return card;
}

export async function listCards(db: DB, userId: string) {
  return db.select().from(cards).where(eq(cards.userId, userId));
}
