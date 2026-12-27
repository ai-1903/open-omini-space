CREATE TABLE "log_exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"filename" text NOT NULL,
	"channel" text,
	"level" text,
	"count" integer NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" text NOT NULL,
	"level" text NOT NULL,
	"event" text NOT NULL,
	"message" text NOT NULL,
	"actor_id" uuid,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "system_logs_channel_known" CHECK ("system_logs"."channel" IN ('system', 'operation')),
	CONSTRAINT "system_logs_level_known" CHECK ("system_logs"."level" IN ('info', 'success', 'warning', 'error'))
);
--> statement-breakpoint
ALTER TABLE "log_exports" ADD CONSTRAINT "log_exports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_logs" ADD CONSTRAINT "system_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "system_logs_channel_occurred_idx" ON "system_logs" USING btree ("channel","occurred_at");--> statement-breakpoint
CREATE INDEX "system_logs_level_occurred_idx" ON "system_logs" USING btree ("level","occurred_at");--> statement-breakpoint
CREATE INDEX "system_logs_actor_occurred_idx" ON "system_logs" USING btree ("actor_id","occurred_at");