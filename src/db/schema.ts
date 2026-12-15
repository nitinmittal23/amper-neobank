import {
  bigint,
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  /** pending | approved | rejected — mirrors the provider's KYC status. */
  kycStatus: text("kyc_status").notNull().default("pending"),
  providerCustomerId: text("provider_customer_id"),
  /** Privy user id (did:privy:...) when the user signed in with Privy. */
  privyUserId: text("privy_user_id").unique(),
  /** The user's Privy embedded wallet (login identity; not used for deposits). */
  walletAddress: text("wallet_address"),
  /** Amper-owned deposit wallet (Privy server wallet). Only Amper can move funds out. */
  depositAddress: text("deposit_address").unique(),
  depositWalletId: text("deposit_wallet_id"),
  /** Amper-owned Solana wallet for USDC deposits on Solana. */
  solanaDepositAddress: text("solana_deposit_address").unique(),
  solanaDepositWalletId: text("solana_deposit_wallet_id"),
  /** Order in which card spend draws from balances. */
  spendOrder: jsonb("spend_order").$type<string[]>().notNull().default(["USD", "USDC", "AED", "EUR", "EURC"]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Ledger accounts. Codes look like `user:<id>:USD` or `system:fx:USD`.
 * Sign convention: a positive posting credits the account, so a user's
 * balance is the plain sum of their postings.
 */
export const ledgerAccounts = pgTable("ledger_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  currency: text("currency").notNull(),
  userId: uuid("user_id").references(() => users.id),
  /** Only user accounts may never go below zero. */
  allowNegative: boolean("allow_negative").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const journalEntries = pgTable("journal_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  kind: text("kind").notNull(),
  description: text("description"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const postings = pgTable(
  "postings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id").notNull().references(() => journalEntries.id),
    accountId: uuid("account_id").notNull().references(() => ledgerAccounts.id),
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
  },
  (t) => [index("postings_account_idx").on(t.accountId)],
);

/** Funds reserved before money leaves: sends, conversions, card authorizations. */
export const holds = pgTable(
  "holds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference").notNull().unique(),
    accountId: uuid("account_id").notNull().references(() => ledgerAccounts.id),
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    /** pending | settled | released */
    status: text("status").notNull().default("pending"),
    /** Holds placed together (e.g. one card purchase across several balances) share a group. */
    groupRef: text("group_ref"),
    /** USD cents this hold covers, for card purchase legs. */
    usdCents: bigint("usd_cents", { mode: "bigint" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("holds_account_status_idx").on(t.accountId, t.status), index("holds_group_idx").on(t.groupRef)],
);

/** Every inbound webhook, stored raw before processing. */
export const providerEvents = pgTable(
  "provider_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("provider_events_unique").on(t.provider, t.eventId)],
);

/** Bank details (fiat) or deposit addresses (crypto) issued to a user. */
export const depositInstructions = pgTable(
  "deposit_instructions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    currency: text("currency").notNull(),
    provider: text("provider").notNull(),
    providerRef: text("provider_ref").notNull(),
    details: jsonb("details").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("deposit_instructions_user_currency").on(t.userId, t.currency)],
);

export const cards = pgTable("cards", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  provider: text("provider").notNull(),
  providerCardId: text("provider_card_id").notNull().unique(),
  last4: text("last4").notNull(),
  /** Which ledger currency card spend draws from. */
  fundingCurrency: text("funding_currency").notNull().default("USDC"),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Card purchases as the user sees them: one row per authorization. */
export const cardTransactions = pgTable("card_transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  cardId: uuid("card_id").notNull().references(() => cards.id),
  /** Our id; also the ledger hold reference `card-auth:<authId>`. */
  authId: text("auth_id").notNull().unique(),
  providerTxId: text("provider_tx_id"),
  merchant: text("merchant").notNull(),
  amountCents: bigint("amount_cents", { mode: "bigint" }).notNull(),
  /** pending | settled | voided | declined */
  status: text("status").notNull(),
  declineReason: text("decline_reason"),
  /** How the purchase was split across balances: [{ currency, amount, usdCents }]. */
  legs: jsonb("legs").$type<{ currency: string; amount: string; usdCents: string }[]>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Money leaving Amper: to a bank account (fiat) or an external wallet (USDC). */
export const withdrawals = pgTable(
  "withdrawals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    /** bank | crypto */
    rail: text("rail").notNull(),
    currency: text("currency").notNull(),
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    /** Bank details or { address, network }. */
    destination: jsonb("destination").$type<Record<string, string>>().notNull(),
    /** pending | completed | failed. The ledger hold is `withdrawal:<id>`. */
    status: text("status").notNull().default("pending"),
    /** Due payout id, or the transaction hash for crypto. */
    providerRef: text("provider_ref").unique(),
    failureReason: text("failure_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("withdrawals_user_idx").on(t.userId), index("withdrawals_status_idx").on(t.status)],
);

/** How far the chain watcher has scanned, per network and token. */
export const chainCursors = pgTable("chain_cursors", {
  id: text("id").primaryKey(),
  lastBlock: bigint("last_block", { mode: "bigint" }).notNull(),
  /** Solana cursors track the newest signature seen instead of a block. */
  lastSignature: text("last_signature"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
