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
  /** The user's Privy embedded wallet; receives their stablecoin deposits. */
  walletAddress: text("wallet_address"),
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
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("holds_account_status_idx").on(t.accountId, t.status)],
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
export const depositInstructions = pgTable("deposit_instructions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  currency: text("currency").notNull(),
  provider: text("provider").notNull(),
  providerRef: text("provider_ref").notNull(),
  details: jsonb("details").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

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
