CREATE TYPE "public"."shadow_status" AS ENUM('open', 'rejected', 'closed');--> statement-breakpoint
CREATE TABLE "grok_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generated_at" timestamp with time zone,
	"analysis" jsonb NOT NULL,
	"proposed" integer NOT NULL,
	"accepted" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shadow_signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL,
	"source" text NOT NULL,
	"pair" text NOT NULL,
	"direction" "signal_direction" NOT NULL,
	"entry" numeric(18, 8) NOT NULL,
	"stop_loss" numeric(18, 8) NOT NULL,
	"take_profit" numeric(18, 8) NOT NULL,
	"confidence" integer,
	"reason" text DEFAULT '' NOT NULL,
	"check" jsonb,
	"status" "shadow_status" NOT NULL,
	"reject_reason" text,
	"result" "outcome_result",
	"exit_price" numeric(18, 8),
	"pips" numeric(12, 1),
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shadow_signals" ADD CONSTRAINT "shadow_signals_report_id_grok_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."grok_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "grok_reports_created_idx" ON "grok_reports" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "shadow_signals_created_idx" ON "shadow_signals" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "shadow_signals_status_idx" ON "shadow_signals" USING btree ("status");