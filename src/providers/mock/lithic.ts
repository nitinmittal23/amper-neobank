import { randomInt, randomUUID } from "node:crypto";
import type { CardIssuer } from "../types";

export const mockLithic: CardIssuer = {
  name: "mock-lithic",
  async createCard() {
    return { providerCardId: `card_${randomUUID()}`, last4: String(randomInt(0, 10_000)).padStart(4, "0") };
  },
};
