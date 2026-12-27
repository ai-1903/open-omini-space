CREATE TABLE "commerce_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"actor_label" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"before_state" jsonb,
	"after_state" jsonb,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_audit_logs_target_type_valid" CHECK ("commerce_audit_logs"."target_type" IN ('offer', 'order', 'tier'))
);
--> statement-breakpoint
ALTER TABLE "reading_orders" DROP CONSTRAINT "reading_orders_status_valid";--> statement-breakpoint
ALTER TABLE "membership_tiers" ADD COLUMN "highlight_card" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_audit_logs" ADD CONSTRAINT "commerce_audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_audit_logs_created_idx" ON "commerce_audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "commerce_audit_logs_target_idx" ON "commerce_audit_logs" USING btree ("target_type","target_id");--> statement-breakpoint
ALTER TABLE "reading_orders" ADD CONSTRAINT "reading_orders_status_valid" CHECK ("reading_orders"."status" IN ('pending', 'fulfilled', 'refunded', 'expired'));