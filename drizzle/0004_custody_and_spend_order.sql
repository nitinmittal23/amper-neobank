ALTER TABLE "card_transactions" ADD COLUMN "legs" jsonb;--> statement-breakpoint
ALTER TABLE "holds" ADD COLUMN "group_ref" text;--> statement-breakpoint
ALTER TABLE "holds" ADD COLUMN "usd_cents" bigint;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deposit_address" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deposit_wallet_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "spend_order" jsonb DEFAULT '["USD","USDC","AED","EUR","EURC"]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "holds_group_idx" ON "holds" USING btree ("group_ref");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_deposit_address_unique" UNIQUE("deposit_address");--> statement-breakpoint
UPDATE "holds" SET "group_ref" = "reference", "usd_cents" = "amount" / 10000 WHERE "reference" LIKE 'card-auth:%' AND "group_ref" IS NULL AND "currency" = 'USDC';
