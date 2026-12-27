ALTER TABLE "travel_tracks" ADD COLUMN "departure_code" text;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "arrival_code" text;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "bound_article_category_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "bound_essay_topic_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "bound_tags" text[];