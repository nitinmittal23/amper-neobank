import { randomInt, randomUUID } from "node:crypto";
import type { CardIssuer } from "../types";

/** In-process stand-in for Lithic: approves every authorization it is sent. */
export const mockLithic: CardIssuer = {
  name: "mock-lithic",
  async createCard() {
    return { providerCardId: `card_${randomUUID()}`, last4: String(randomInt(0, 10_000)).padStart(4, "0") };
  },
  async simulateAuthorization() {
    return { providerTxId: `txn_${randomUUID()}`, approved: true, result: "APPROVED" };
  },
  async simulateClearing() {},
  async simulateVoid() {},
};
