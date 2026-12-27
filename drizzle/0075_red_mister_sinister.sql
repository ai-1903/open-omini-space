ALTER TABLE "romance_entries" ADD COLUMN "platforms" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "romance_entries" ADD COLUMN "video_specs" text[] DEFAULT '{}' NOT NULL;