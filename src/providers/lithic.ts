import Lithic from "lithic";
import type { CardIssuer } from "./types";

/**
 * Lithic sandbox. Amper decides approve/decline against its own ledger first
 * (the job Lithic's Auth Stream Access webhook would do in production, which
 * needs a public URL), then sends the authorization to Lithic so the card
 * activity is real on Lithic's side too.
 */
export function lithicIssuer(apiKey: string): CardIssuer {
  const client = new Lithic({ apiKey, environment: "sandbox" });
  return {
    name: "lithic",

    async createCard() {
      const card = await client.cards.create({ type: "VIRTUAL", memo: "Amper virtual card" });
      return { providerCardId: card.token, last4: card.last_four };
    },

    async simulateAuthorization({ providerCardId, amountCents, merchant }) {
      const card = await client.cards.retrieve(providerCardId);
      if (!card.pan) throw new Error("Lithic did not return a PAN for this sandbox card");
      const res = await client.transactions.simulateAuthorization({
        amount: amountCents,
        descriptor: merchant.slice(0, 25),
        pan: card.pan,
      });
      if (!res.token) throw new Error("Lithic did not return a transaction token");
      const txn = await client.transactions.retrieve(res.token);
      return { providerTxId: res.token, approved: txn.result === "APPROVED", result: txn.result };
    },

    async simulateClearing({ providerTxId, amountCents }) {
      await client.transactions.simulateClearing({ token: providerTxId, amount: amountCents });
    },

    async simulateVoid({ providerTxId, amountCents }) {
      await client.transactions.simulateVoid({ token: providerTxId, amount: amountCents });
    },
  };
}
