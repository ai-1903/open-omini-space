CREATE TYPE "public"."monument_kind" AS ENUM('annual', 'single');--> statement-breakpoint
CREATE TYPE "public"."monument_level" AS ENUM('normal', 'zero');--> statement-breakpoint
CREATE TYPE "public"."page_app" AS ENUM('default', 'full-width', 'blank');--> statement-breakpoint
CREATE TYPE "public"."page_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TYPE "public"."traffic_event_kind" AS ENUM('inbound', 'read');--> statement-breakpoint
CREATE TABLE "monument_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"message" text,
	"kind" "monument_kind" DEFAULT 'annual' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"level" "monument_level" DEFAULT 'normal' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monument_entries_title_not_blank" CHECK (length(btrim("monument_entries"."title", E' \t\r\n')) > 0),
	CONSTRAINT "monument_entries_range_ordered" CHECK ("monument_entries"."ends_on" IS NULL OR "monument_entries"."ends_on" >= "monument_entries"."starts_on")
);
--> statement-breakpoint
CREATE TABLE "music_tracks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"artist" text,
	"album" text,
	"audio_url" text NOT NULL,
	"cover" text,
	"duration_seconds" integer DEFAULT 0 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "music_tracks_title_not_blank" CHECK (length(btrim("music_tracks"."title", E' \t\r\n')) > 0),
	CONSTRAINT "music_tracks_audio_not_blank" CHECK (length(btrim("music_tracks"."audio_url", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"content_format" "content_format" DEFAULT 'markdown' NOT NULL,
	"excerpt" text,
	"status" "page_status" DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"meta" jsonb DEFAULT '{"app":"default"}'::jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pages_title_not_blank" CHECK (length(btrim("pages"."title", E' \t\r\n')) > 0),
	CONSTRAINT "pages_slug_not_blank" CHECK (length(btrim("pages"."slug", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "traffic_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "traffic_event_kind" NOT NULL,
	"path" text NOT NULL,
	"referrer_host" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "traffic_events_path_not_blank" CHECK (length(btrim("traffic_events"."path", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "travel_tracks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"region" text,
	"country" text,
	"cover" text,
	"tag" text,
	"started_on" date,
	"ended_on" date,
	"summary" text,
	"content" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"published" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "travel_tracks_title_not_blank" CHECK (length(btrim("travel_tracks"."title", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "travel_witnesses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_id" uuid,
	"title" text NOT NULL,
	"content" text,
	"media_url" text,
	"occurred_on" date,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "travel_witnesses_title_not_blank" CHECK (length(btrim("travel_witnesses"."title", E' \t\r\n')) > 0)
);
--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD CONSTRAINT "travel_witnesses_track_id_travel_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."travel_tracks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "monument_entries_enabled_idx" ON "monument_entries" USING btree ("enabled");--> statement-breakpoint
CREATE INDEX "monument_entries_sort_idx" ON "monument_entries" USING btree ("sort_order");--> statement-breakpoint
CREATE INDEX "music_tracks_enabled_idx" ON "music_tracks" USING btree ("enabled");--> statement-breakpoint
CREATE INDEX "music_tracks_sort_idx" ON "music_tracks" USING btree ("sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "pages_slug_unique" ON "pages" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "pages_status_idx" ON "pages" USING btree ("status");--> statement-breakpoint
CREATE INDEX "pages_published_idx" ON "pages" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "pages_sort_idx" ON "pages" USING btree ("sort_order");--> statement-breakpoint
CREATE INDEX "traffic_events_kind_time_idx" ON "traffic_events" USING btree ("kind","occurred_at");--> statement-breakpoint
CREATE INDEX "traffic_events_path_idx" ON "traffic_events" USING btree ("path");--> statement-breakpoint
CREATE INDEX "traffic_events_referrer_idx" ON "traffic_events" USING btree ("referrer_host");--> statement-breakpoint
CREATE INDEX "travel_tracks_published_idx" ON "travel_tracks" USING btree ("published");--> statement-breakpoint
CREATE INDEX "travel_tracks_sort_idx" ON "travel_tracks" USING btree ("sort_order");--> statement-breakpoint
CREATE INDEX "travel_witnesses_track_idx" ON "travel_witnesses" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "travel_witnesses_sort_idx" ON "travel_witnesses" USING btree ("sort_order");