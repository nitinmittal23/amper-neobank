import { z } from "zod";
import { getDb } from "@/db/client";
import { handle } from "@/lib/http";
import { createUser } from "@/services/users";

const body = z.object({ email: z.email(), name: z.string().min(1) });

export async function POST(req: Request) {
  return handle(async () => createUser(getDb(), body.parse(await req.json())));
}
