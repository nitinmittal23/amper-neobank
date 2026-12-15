import type { Currency } from "@/lib/money";

/**
 * The bank/ramp provider (Due in the recommended stack). Everything the app
 * needs from it goes through this interface so it can be swapped for Bridge.
 */
export interface RampProvider {
  name: string;
  createCustomer(input: { email: string; name: string }): Promise<{ customerId: string; kycUrl?: string }>;
  createDepositInstructions(input: {
    customerId: string;
    currency: Currency;
  }): Promise<{ providerRef: string; details: Record<string, string> }>;
  getQuote(input: { from: Currency; to: Currency; amount: bigint }): Promise<Quote>;
}

export type Quote = {
  id: string;
  from: Currency;
  to: Currency;
  amountIn: bigint;
  amountOut: bigint;
  /** Rate scaled by 1e8. */
  rateE8: bigint;
  expiresAt: Date;
};

export type IssuerAuthResult = { providerTxId: string; approved: boolean; result: string };

/**
 * The card issuer (Lithic sandbox now; Rain, Reap or Bridge + Stripe later).
 * In sandbox we drive purchases ourselves with the issuer's simulate API.
 */
export interface CardIssuer {
  name: string;
  createCard(input: { userId: string }): Promise<{ providerCardId: string; last4: string }>;
  simulateAuthorization(input: { providerCardId: string; amountCents: number; merchant: string }): Promise<IssuerAuthResult>;
  simulateClearing(input: { providerTxId: string; amountCents: number }): Promise<void>;
  simulateVoid(input: { providerTxId: string; amountCents: number }): Promise<void>;
}

/** Webhook events after each provider's payload has been normalized. */
export type NormalizedEvent =
  | { id: string; type: "kyc.approved"; data: { customerId: string } }
  | { id: string; type: "deposit.fiat.completed"; data: { customerId: string; currency: Currency; amount: string } }
  | { id: string; type: "deposit.crypto.confirmed"; data: { customerId: string; currency: Currency; amount: string; txHash: string; from?: string } }
  | { id: string; type: "card.authorization"; data: { providerCardId: string; authId: string; amountCents: string } }
  | { id: string; type: "card.clearing"; data: { providerCardId: string; authId: string; amountCents: string } }
  | { id: string; type: "card.reversal"; data: { providerCardId: string; authId: string } };
