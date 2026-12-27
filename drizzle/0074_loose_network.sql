CREATE TYPE "public"."romance_kind" AS ENUM('movie', 'novel', 'anime', 'game');--> statement-breakpoint
CREATE TYPE "public"."romance_recommendation" AS ENUM('recommend', 'neutral', 'negative');--> statement-breakpoint
CREATE TABLE "romance_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "romance_kind" NOT NULL,
	"title" text NOT NULL,
	"creator" text,
	"year" integer,
	"cover" text,
	"status" text,
	"recommendation" "romance_recommendation",
	"progress" text,
	"genres" text[] DEFAULT '{}' NOT NULL,
	"description" text,
	"review" text,
	"rating" integer,
	"external_url" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "romance_entries_title_not_blank" CHECK (length(btrim("romance_entries"."title", E' \t\r\n')) > 0),
	CONSTRAINT "romance_entries_rating_range" CHECK ("romance_entries"."rating" is null or ("romance_entries"."rating" between 1 and 10))
);
--> statement-breakpoint
CREATE INDEX "romance_entries_kind_idx" ON "romance_entries" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "romance_entries_published_idx" ON "romance_entries" USING btree ("published");--> statement-breakpoint
CREATE INDEX "romance_entries_sort_idx" ON "romance_entries" USING btree ("sort_order");