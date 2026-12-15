import { createHmac, timingSafeEqual } from "node:crypto";
import { getDb } from "@/db/client";
import { handle, json } from "@/lib/http";
import type { NormalizedEvent } from "@/providers/types";
import { handleEvent } from "@/services/events";

/**
 * Inbound provider webhooks. Today this accepts events already in the
 * normalized shape, signed with HMAC-SHA256 of the raw body using
 * WEBHOOK_SECRET_<PROVIDER>. When the real Due and Lithic adapters land, each
 * gets its own signature check and a mapper from its payload to NormalizedEvent.
 */
export async function POST(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const secret = process.env[`WEBHOOK_SECRET_${provider.toUpperCase()}`];
  if (!secret) return json({ error: `No webhook secret configured for ${provider}` }, 404);

  const raw = await req.text();
  const signature = req.headers.get("x-signature") ?? "";
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  const valid =
    signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  if (!valid) return json({ error: "Invalid signature" }, 401);

  return handle(async () => handleEvent(getDb(), provider, JSON.parse(raw) as NormalizedEvent));
}
