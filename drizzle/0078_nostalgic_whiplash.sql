ALTER TABLE "media" ADD COLUMN "display_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_backends" ADD COLUMN "cdn_url" text DEFAULT '' NOT NULL;