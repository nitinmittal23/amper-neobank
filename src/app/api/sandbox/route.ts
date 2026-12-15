import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDb } from "@/db/client";
import { handle, json } from "@/lib/http";
import { CURRENCIES, CURRENCY_CODES } from "@/lib/money";
import { handleEvent } from "@/services/events";

/**
 * Stand-in for the provider dashboards' "simulate" buttons. Each action builds
 * the webhook event the provider would send and runs it through the same
 * handler as a real webhook.
 */
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve-kyc"), customerId: z.string() }),
  z.object({ action: z.literal("deposit"), customerId: z.string(), currency: z.enum(CURRENCY_CODES), amount: z.string() }),
  z.object({ action: z.literal("card-auth"), providerCardId: z.string(), amountCents: z.string() }),
  z.object({ action: z.literal("card-clear"), providerCardId: z.string(), authId: z.string(), amountCents: z.string() }),
  z.object({ action: z.literal("card-reverse"), providerCardId: z.string(), authId: z.string() }),
]);

export async function POST(req: Request) {
  if (process.env.SANDBOX_ENABLED !== "true") return json({ error: "Sandbox actions are disabled" }, 403);
  return handle(async () => {
    const input = body.parse(await req.json());
    const db = getDb();
    const id = `sim_${randomUUID()}`;
    switch (input.action) {
      case "approve-kyc":
        return handleEvent(db, "due", { id, type: "kyc.approved", data: { customerId: input.customerId } });
      case "deposit": {
        const crypto = CURRENCIES[input.currency].kind === "crypto";
        return crypto
          ? handleEvent(db, "chain", {
              id,
              type: "deposit.crypto.confirmed",
              data: { customerId: input.customerId, currency: input.currency, amount: input.amount, txHash: `0x${randomUUID().replaceAll("-", "")}` },
            })
          : handleEvent(db, "due", {
              id,
              type: "deposit.fiat.completed",
              data: { customerId: input.customerId, currency: input.currency, amount: input.amount },
            });
      }
      case "card-auth": {
        const authId = `auth_${randomUUID()}`;
        const result = await handleEvent(db, "lithic", {
          id,
          type: "card.authorization",
          data: { providerCardId: input.providerCardId, authId, amountCents: input.amountCents },
        });
        return { ...result, authId };
      }
      case "card-clear":
        return handleEvent(db, "lithic", { id, type: "card.clearing", data: input });
      case "card-reverse":
        return handleEvent(db, "lithic", { id, type: "card.reversal", data: input });
    }
  });
}
