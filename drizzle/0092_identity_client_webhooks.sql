ALTER TABLE "identity_clients" ADD COLUMN IF NOT EXISTS "webhook_url" text;
ALTER TABLE "identity_clients" ADD COLUMN IF NOT EXISTS "webhook_online" boolean DEFAULT true NOT NULL;
ALTER TABLE "identity_clients" ADD COLUMN IF NOT EXISTS "webhook_last_synced_at" timestamp with time zone;
ALTER TABLE "identity_clients" ADD COLUMN IF NOT EXISTS "webhook_last_error" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "identity_webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"user_id" uuid,
	"event" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "identity_webhook_deliveries_event_valid" CHECK ("identity_webhook_deliveries"."event" IN ('membership.updated', 'membership.batch_sync')),
	CONSTRAINT "identity_webhook_deliveries_status_valid" CHECK ("identity_webhook_deliveries"."status" IN ('pending', 'delivered', 'failed'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "identity_webhook_deliveries" ADD CONSTRAINT "identity_webhook_deliveries_client_id_identity_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."identity_clients"("client_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "identity_webhook_deliveries" ADD CONSTRAINT "identity_webhook_deliveries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "identity_webhook_deliveries_due_idx" ON "identity_webhook_deliveries" USING btree ("status","next_attempt_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "identity_webhook_deliveries_client_idx" ON "identity_webhook_deliveries" USING btree ("client_id","status");
