ALTER TABLE "users" ADD COLUMN "privy_user_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "wallet_address" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_privy_user_id_unique" UNIQUE("privy_user_id");