import { lithicIssuer } from "./lithic";
import { mockDue } from "./mock/due";
import { mockLithic } from "./mock/lithic";
import type { CardIssuer, RampProvider } from "./types";

/**
 * Each provider is real when its key is set, otherwise an in-process mock.
 * The Due adapter is still mock-only until its sandbox keys arrive.
 */
export function getProviders(): { ramp: RampProvider; cards: CardIssuer } {
  const lithicKey = process.env.LITHIC_API_KEY;
  return {
    ramp: mockDue,
    cards: lithicKey && process.env.CARD_PROVIDER !== "mock" ? lithicIssuer(lithicKey) : mockLithic,
  };
}
