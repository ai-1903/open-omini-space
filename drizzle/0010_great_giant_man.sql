ALTER TYPE "public"."setting_owner" ADD VALUE 'app' BEFORE 'system';--> statement-breakpoint
ALTER TABLE "site_settings" ADD COLUMN "domain" text DEFAULT '' NOT NULL;