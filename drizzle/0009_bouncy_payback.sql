CREATE TYPE "public"."setting_owner" AS ENUM('custom', 'system');--> statement-breakpoint
ALTER TABLE "site_settings" ADD COLUMN "value_type" text DEFAULT 'text' NOT NULL;--> statement-breakpoint
ALTER TABLE "site_settings" ADD COLUMN "owner" "setting_owner" DEFAULT 'custom' NOT NULL;