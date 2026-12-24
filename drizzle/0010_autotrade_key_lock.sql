ALTER TABLE "trading_accounts" ADD COLUMN "bound_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trading_accounts" ADD COLUMN "refused_login" text;--> statement-breakpoint
ALTER TABLE "trading_accounts" ADD COLUMN "refused_server" text;--> statement-breakpoint
ALTER TABLE "trading_accounts" ADD COLUMN "refused_at" timestamp with time zone;