CREATE TYPE "public"."execution_status" AS ENUM('sent', 'placed', 'filled', 'skipped', 'failed', 'closed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."trading_platform" AS ENUM('mt5');--> statement-breakpoint
CREATE TABLE "trade_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"signal_id" uuid NOT NULL,
	"status" "execution_status" NOT NULL,
	"reason" text,
	"ticket" text,
	"lots" numeric(12, 2),
	"price" numeric(18, 8),
	"profit" numeric(18, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trading_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"label" text NOT NULL,
	"platform" "trading_platform" DEFAULT 'mt5' NOT NULL,
	"key_hash" text NOT NULL,
	"key_prefix" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"enabled_at" timestamp with time zone,
	"consent_at" timestamp with time zone,
	"settings" jsonb NOT NULL,
	"broker" text,
	"server" text,
	"login" text,
	"account_type" text,
	"currency" text,
	"balance" numeric(18, 2),
	"equity" numeric(18, 2),
	"ea_version" text,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "trading_accounts_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
ALTER TABLE "trade_executions" ADD CONSTRAINT "trade_executions_account_id_trading_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."trading_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_executions" ADD CONSTRAINT "trade_executions_signal_id_signals_id_fk" FOREIGN KEY ("signal_id") REFERENCES "public"."signals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trading_accounts" ADD CONSTRAINT "trading_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trade_executions_account_signal_uq" ON "trade_executions" USING btree ("account_id","signal_id");--> statement-breakpoint
CREATE INDEX "trade_executions_created_idx" ON "trade_executions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "trading_accounts_user_idx" ON "trading_accounts" USING btree ("user_id");