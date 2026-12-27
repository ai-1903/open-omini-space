ALTER TABLE "essays" ADD COLUMN "recipient" text;--> statement-breakpoint
ALTER TABLE "essays" ADD COLUMN "sender" text;--> statement-breakpoint
ALTER TABLE "essays" ADD COLUMN "is_private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "essays" ADD COLUMN "private_password_hash" text;--> statement-breakpoint
ALTER TABLE "essays" ADD CONSTRAINT "essays_private_password_requires_private" CHECK ("essays"."is_private" OR "essays"."private_password_hash" IS NULL);