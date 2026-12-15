import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { userForPrivyLogin, verifyRequest } from "@/lib/privy";

/** Exchange a Privy access token for the Amper user, creating it on first login. */
export async function POST(req: Request) {
  return handle(async () => userForPrivyLogin(getDb(), await verifyRequest(req)));
}
