CREATE TABLE "security_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"kind" text NOT NULL,
	"user_id" uuid,
	"device_id" text,
	"ip_bucket" text,
	"content_hash" text,
	"feature" text,
	"provider" text,
	"metadata" jsonb,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "security_events_kind_known" CHECK ("security_events"."kind" IN ('negative', 'neutral', 'positive'))
);
--> statement-breakpoint
CREATE TABLE "security_subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_key" text NOT NULL,
	"kind" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verification_pass_count" integer DEFAULT 0 NOT NULL,
	"metadata" jsonb,
	CONSTRAINT "security_subjects_kind_known" CHECK ("security_subjects"."kind" IN ('user', 'device', 'ip')),
	CONSTRAINT "security_subjects_key_matches_kind" CHECK ("security_subjects"."subject_key" LIKE "security_subjects"."kind" || ':%')
);
--> statement-breakpoint
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "security_events_user_occurred_idx" ON "security_events" USING btree ("user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "security_events_device_occurred_idx" ON "security_events" USING btree ("device_id","occurred_at");--> statement-breakpoint
CREATE INDEX "security_events_ip_occurred_idx" ON "security_events" USING btree ("ip_bucket","occurred_at");--> statement-breakpoint
CREATE INDEX "security_events_type_occurred_idx" ON "security_events" USING btree ("type","occurred_at");--> statement-breakpoint
CREATE INDEX "security_events_expires_at_idx" ON "security_events" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "security_subjects_key_unique" ON "security_subjects" USING btree ("subject_key");--> statement-breakpoint
CREATE INDEX "security_subjects_last_seen_idx" ON "security_subjects" USING btree ("last_seen_at");