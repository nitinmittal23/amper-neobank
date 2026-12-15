import { mockDue } from "./mock/due";
import { mockLithic } from "./mock/lithic";
import type { CardIssuer, RampProvider } from "./types";

/**
 * PROVIDER_MODE=mock (default) uses in-process fakes. Real Due and Lithic
 * adapters go here once sandbox keys arrive; they implement the same
 * interfaces, so nothing else changes.
 */
export function getProviders(): { ramp: RampProvider; cards: CardIssuer } {
  const mode = process.env.PROVIDER_MODE ?? "mock";
  if (mode !== "mock") {
    throw new Error(`PROVIDER_MODE=${mode} is not implemented yet. Add the real adapter in src/providers/.`);
  }
  return { ramp: mockDue, cards: mockLithic };
}
