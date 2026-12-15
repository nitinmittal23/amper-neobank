import { PrivyClient } from "@privy-io/node";
import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import type { DB } from "@/db/types";
import { createUser } from "@/services/users";

export const privyEnabled = () => Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID && process.env.PRIVY_APP_SECRET);

let client: PrivyClient | undefined;
function privy() {
  client ??= new PrivyClient({
    appId: process.env.NEXT_PUBLIC_PRIVY_APP_ID!,
    appSecret: process.env.PRIVY_APP_SECRET!,
  });
  return client;
}

export class UnauthorizedError extends Error {}

function bearer(req: Request) {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) throw new UnauthorizedError("Sign in required");
  return token;
}

/** Verify the Privy access token and return the Privy user id. */
export async function verifyRequest(req: Request): Promise<string> {
  try {
    const { user_id } = await privy().utils().auth().verifyAccessToken(bearer(req));
    return user_id;
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    throw new UnauthorizedError("Invalid or expired session");
  }
}

/** Find the Amper user for a Privy login, creating one (with ledger accounts) on first sign-in. */
export async function userForPrivyLogin(db: DB, privyUserId: string) {
  const [existing] = await db.select().from(users).where(eq(users.privyUserId, privyUserId));
  const profile = await privy().users()._get(privyUserId);
  const email = profile.linked_accounts.find((a) => a.type === "email") as { address: string } | undefined;
  const wallet = profile.linked_accounts.find(
    (a) => a.type === "wallet" && "connector_type" in a && a.connector_type === "embedded" && "chain_type" in a && a.chain_type === "ethereum",
  ) as { address: string } | undefined;

  if (existing) {
    if (wallet && existing.walletAddress !== wallet.address) {
      const [updated] = await db.update(users).set({ walletAddress: wallet.address }).where(eq(users.id, existing.id)).returning();
      return updated;
    }
    return existing;
  }
  if (!email) throw new Error("Sign in with email so we can open your account");
  return createUser(db, {
    email: email.address,
    name: email.address.split("@")[0],
    privyUserId,
    walletAddress: wallet?.address,
  });
}

/**
 * Check the caller may act on `userId`. With Privy configured the request must
 * carry a valid access token for that user; without it (local mock mode) any
 * caller is accepted.
 */
export async function authorize(db: DB, req: Request, userId: string) {
  if (!privyEnabled()) return;
  const privyUserId = await verifyRequest(req);
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user || user.privyUserId !== privyUserId) throw new UnauthorizedError("Not your account");
}
