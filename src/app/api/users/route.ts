import { z } from "zod";
import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { privyEnabled } from "@/lib/privy";
import { createUser } from "@/services/users";

const body = z.object({ email: z.email(), name: z.string().min(1) });

export async function POST(req: Request) {
  return handle(async () => {
    if (privyEnabled()) throw new Error("Sign in with Privy instead");
    return createUser(getDb(), body.parse(await req.json()));
  });
}
