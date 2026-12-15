ALTER TABLE "chain_cursors" ADD COLUMN "last_signature" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "solana_deposit_address" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "solana_deposit_wallet_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_solana_deposit_address_unique" UNIQUE("solana_deposit_address");