CREATE TYPE "public"."order_type" AS ENUM('market', 'buy_limit', 'sell_limit', 'buy_stop', 'sell_stop');--> statement-breakpoint
ALTER TABLE "shadow_signals" ADD COLUMN "order_type" "order_type";--> statement-breakpoint
ALTER TABLE "shadow_signals" ADD COLUMN "ref_price" numeric(18, 8);--> statement-breakpoint
ALTER TABLE "shadow_signals" ADD COLUMN "valid_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shadow_signals" ADD COLUMN "filled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shadow_signals" ADD COLUMN "last_price" numeric(18, 8);--> statement-breakpoint
ALTER TABLE "shadow_signals" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "signals" ADD COLUMN "order_type" "order_type";--> statement-breakpoint
ALTER TABLE "signals" ADD COLUMN "ref_price" numeric(18, 8);--> statement-breakpoint
ALTER TABLE "signals" ADD COLUMN "valid_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "signals" ADD COLUMN "filled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "signals" ADD COLUMN "last_price" numeric(18, 8);--> statement-breakpoint
ALTER TABLE "signals" ADD COLUMN "checked_at" timestamp with time zone;