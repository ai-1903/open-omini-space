ALTER TABLE "romance_entries" ADD COLUMN "portrait_cover" text;--> statement-breakpoint
ALTER TABLE "romance_entries" ADD COLUMN "backdrop_url" text;--> statement-breakpoint
ALTER TABLE "romance_entries" ADD COLUMN "backdrop_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "romance_entries" ADD COLUMN "series_total" integer;--> statement-breakpoint
ALTER TABLE "romance_entries" ADD COLUMN "series_watched" integer;--> statement-breakpoint
ALTER TABLE "romance_entries" ADD COLUMN "production" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "romance_entries" ADD COLUMN "attributes" jsonb DEFAULT '{}'::jsonb NOT NULL;