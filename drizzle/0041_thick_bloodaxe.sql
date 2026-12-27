CREATE TYPE "public"."live_text_message_kind" AS ENUM('text', 'img');--> statement-breakpoint
CREATE TYPE "public"."live_text_part_kind" AS ENUM('markdown', 'chat');--> statement-breakpoint
CREATE TYPE "public"."live_text_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TABLE "live_text_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"part_id" uuid NOT NULL,
	"speaker_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"kind" "live_text_message_kind" DEFAULT 'text' NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "live_text_parts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"text_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"kind" "live_text_part_kind" DEFAULT 'markdown' NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "live_text_speakers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"text_id" uuid NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"avatar_url" text,
	"is_sender" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "live_texts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"content" text NOT NULL,
	"status" "live_text_status" DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"source" text,
	"author" text,
	"author_avatar_url" text,
	"default_avatar_url" text,
	"tail_image_url" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "live_texts_content_not_blank" CHECK (length(btrim("live_texts"."content", E' \t\r\n')) > 0)
);
--> statement-breakpoint
ALTER TABLE "live_text_messages" ADD CONSTRAINT "live_text_messages_part_id_live_text_parts_id_fk" FOREIGN KEY ("part_id") REFERENCES "public"."live_text_parts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_text_messages" ADD CONSTRAINT "live_text_messages_speaker_id_live_text_speakers_id_fk" FOREIGN KEY ("speaker_id") REFERENCES "public"."live_text_speakers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_text_parts" ADD CONSTRAINT "live_text_parts_text_id_live_texts_id_fk" FOREIGN KEY ("text_id") REFERENCES "public"."live_texts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_text_speakers" ADD CONSTRAINT "live_text_speakers_text_id_live_texts_id_fk" FOREIGN KEY ("text_id") REFERENCES "public"."live_texts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_text_messages_part_idx" ON "live_text_messages" USING btree ("part_id","sort_order");--> statement-breakpoint
CREATE INDEX "live_text_parts_text_idx" ON "live_text_parts" USING btree ("text_id","sort_order");--> statement-breakpoint
CREATE INDEX "live_text_speakers_text_idx" ON "live_text_speakers" USING btree ("text_id","sort_order");--> statement-breakpoint
CREATE INDEX "live_texts_status_idx" ON "live_texts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "live_texts_published_idx" ON "live_texts" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "live_texts_sort_idx" ON "live_texts" USING btree ("sort_order");