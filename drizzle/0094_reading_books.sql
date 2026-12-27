CREATE TYPE "public"."book_access_mode" AS ENUM('free', 'paid');--> statement-breakpoint
CREATE TYPE "public"."book_cover_mode" AS ENUM('media', 'generator');--> statement-breakpoint
CREATE TYPE "public"."book_pricing_mode" AS ENUM('buyout', 'subscription', 'both');--> statement-breakpoint
CREATE TYPE "public"."book_serial_status" AS ENUM('ongoing', 'finished', 'paused');--> statement-breakpoint
CREATE TYPE "public"."book_status" AS ENUM('draft', 'published', 'archived');--> statement-breakpoint
ALTER TYPE "public"."reading_product_kind" ADD VALUE 'book';--> statement-breakpoint
ALTER TYPE "public"."reading_product_kind" ADD VALUE 'book_series';--> statement-breakpoint
ALTER TYPE "public"."reading_product_kind" ADD VALUE 'book_chapter';--> statement-breakpoint
CREATE TABLE "book_acts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_acts_scope_unique" UNIQUE("book_id","id"),
	CONSTRAINT "book_acts_order_unique" UNIQUE("book_id","sort_order"),
	CONSTRAINT "book_acts_valid" CHECK ("book_acts"."sort_order" >= 0 AND "book_acts"."revision" >= 1 AND length(btrim("book_acts"."title", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "book_categories" (
	"book_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	CONSTRAINT "book_categories_book_id_category_id_pk" PRIMARY KEY("book_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "book_chapter_progress" (
	"user_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"chapter_id" uuid NOT NULL,
	"progress_percent" integer NOT NULL,
	"chapter_revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_chapter_progress_user_id_chapter_id_pk" PRIMARY KEY("user_id","chapter_id"),
	CONSTRAINT "book_chapter_progress_valid" CHECK ("book_chapter_progress"."progress_percent" BETWEEN 0 AND 100 AND "book_chapter_progress"."chapter_revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE "book_chapters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"act_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"sort_order" integer NOT NULL,
	"content_format" "content_format" DEFAULT 'markdown' NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"content_block_count" integer DEFAULT 0 NOT NULL,
	"launch_trial_excerpt" text,
	"trial_excerpt" text,
	"trial_policy" text DEFAULT 'free' NOT NULL,
	"trial_positions" integer,
	"word_count" integer DEFAULT 0 NOT NULL,
	"status" "book_status" DEFAULT 'draft' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_chapters_scope_unique" UNIQUE("book_id","id"),
	CONSTRAINT "book_chapters_slug_unique" UNIQUE("book_id","slug"),
	CONSTRAINT "book_chapters_order_unique" UNIQUE("act_id","sort_order"),
	CONSTRAINT "book_chapters_valid" CHECK ("book_chapters"."sort_order" >= 0 AND "book_chapters"."word_count" >= 0 AND "book_chapters"."revision" >= 1
    AND "book_chapters"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("book_chapters"."slug") <= 80
    AND length(btrim("book_chapters"."title", E' \t\r\n')) > 0 AND ("book_chapters"."status" <> 'published' OR "book_chapters"."published_at" IS NOT NULL)),
	CONSTRAINT "book_chapters_trial" CHECK ("book_chapters"."content_block_count" >= 0 AND (("book_chapters"."trial_policy" = 'trial' AND "book_chapters"."trial_excerpt" IS NOT NULL
    AND "book_chapters"."trial_positions" IS NOT NULL AND "book_chapters"."trial_positions" > 0 AND length(btrim("book_chapters"."trial_excerpt", E' \t\r\n')) > 0)
    OR ("book_chapters"."trial_policy" IN ('free', 'paid') AND "book_chapters"."trial_excerpt" IS NULL AND "book_chapters"."trial_positions" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "book_editor_drafts" (
	"book_id" uuid PRIMARY KEY NOT NULL,
	"base_revision" integer DEFAULT 1 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"payload" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_editor_drafts_valid" CHECK ("book_editor_drafts"."base_revision" >= 1 AND "book_editor_drafts"."revision" >= 1 AND jsonb_typeof("book_editor_drafts"."payload") = 'object')
);
--> statement-breakpoint
CREATE TABLE "book_follows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"book_id" uuid,
	"series_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_follows_target" CHECK (num_nonnulls("book_follows"."book_id", "book_follows"."series_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "book_highlight_segments" (
	"highlight_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"block_key" text NOT NULL,
	"start_offset" integer NOT NULL,
	"end_offset" integer NOT NULL,
	"quote_text" text NOT NULL,
	CONSTRAINT "book_highlight_segments_highlight_id_ordinal_pk" PRIMARY KEY("highlight_id","ordinal"),
	CONSTRAINT "book_highlight_segments_block_unique" UNIQUE("highlight_id","block_key"),
	CONSTRAINT "book_highlight_segments_valid" CHECK ("book_highlight_segments"."ordinal" BETWEEN 0 AND 31 AND "book_highlight_segments"."block_key" ~ '^[a-zA-Z0-9_-]{1,128}$'
    AND "book_highlight_segments"."start_offset" >= 0 AND length("book_highlight_segments"."quote_text") BETWEEN 1 AND 2000 AND "book_highlight_segments"."end_offset" - "book_highlight_segments"."start_offset" = length("book_highlight_segments"."quote_text"))
);
--> statement-breakpoint
CREATE TABLE "book_highlights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"chapter_id" uuid NOT NULL,
	"chapter_revision" integer DEFAULT 1 NOT NULL,
	"color" text DEFAULT 'red' NOT NULL,
	"note_title" text,
	"note_content_json" jsonb,
	"note_content_text" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_highlights_valid" CHECK ("book_highlights"."color" = 'red' AND "book_highlights"."revision" >= 1 AND "book_highlights"."chapter_revision" >= 1
    AND ("book_highlights"."note_title" IS NULL OR length(btrim("book_highlights"."note_title")) BETWEEN 1 AND 60)
    AND ("book_highlights"."note_content_json" IS NULL OR jsonb_typeof("book_highlights"."note_content_json") = 'object')
    AND ("book_highlights"."note_content_text" IS NULL OR length("book_highlights"."note_content_text") <= 2000))
);
--> statement-breakpoint
CREATE TABLE "book_reading_progress" (
	"user_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"chapter_id" uuid NOT NULL,
	"progress_percent" integer NOT NULL,
	"chapter_revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"block_anchor" text,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "book_reading_progress_user_id_book_id_pk" PRIMARY KEY("user_id","book_id"),
	CONSTRAINT "book_reading_progress_valid" CHECK ("book_reading_progress"."progress_percent" BETWEEN 0 AND 100 AND "book_reading_progress"."chapter_revision" >= 1
    AND "book_reading_progress"."revision" >= 1 AND ("book_reading_progress"."block_anchor" IS NULL OR length("book_reading_progress"."block_anchor") <= 128))
);
--> statement-breakpoint
CREATE TABLE "book_review_meta" (
	"comment_id" uuid PRIMARY KEY NOT NULL,
	"rating" integer NOT NULL,
	"review_title" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_review_meta_valid" CHECK ("book_review_meta"."rating" BETWEEN 1 AND 5
    AND length(btrim("book_review_meta"."review_title")) BETWEEN 1 AND 40 AND "book_review_meta"."revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE "book_series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"description" text DEFAULT '' NOT NULL,
	"cover_mode" "book_cover_mode" DEFAULT 'media' NOT NULL,
	"cover_media_id" uuid,
	"cover_generator_config" jsonb,
	"access_mode" "book_access_mode" DEFAULT 'free' NOT NULL,
	"pricing_mode" "book_pricing_mode" DEFAULT 'buyout' NOT NULL,
	"buyout_amount_minor" integer,
	"buyout_currency" text,
	"subscription_amount_minor" integer,
	"subscription_currency" text,
	"subscription_days" integer,
	"separate_member_price" boolean DEFAULT false NOT NULL,
	"member_price_minor" integer,
	"member_price_currency" text,
	"status" "book_status" DEFAULT 'draft' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"keep_free_books_free" boolean DEFAULT true NOT NULL,
	CONSTRAINT "book_series_slug_unique" UNIQUE("slug"),
	CONSTRAINT "book_series_slug_title" CHECK ("book_series"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("book_series"."slug") <= 80 AND length(btrim("book_series"."title", E' \t\r\n')) > 0),
	CONSTRAINT "book_series_publication" CHECK ("book_series"."revision" >= 1 AND ("book_series"."status" <> 'published' OR "book_series"."published_at" IS NOT NULL)),
	CONSTRAINT "book_series_cover" CHECK ("book_series"."cover_mode" <> 'generator' OR ("book_series"."cover_generator_config" IS NOT NULL AND jsonb_typeof("book_series"."cover_generator_config") = 'object')),
	CONSTRAINT "book_series_prices" CHECK ("book_series"."buyout_amount_minor" IS NOT NULL AND "book_series"."buyout_currency" IS NOT NULL AND "book_series"."buyout_amount_minor" >= 0 AND "book_series"."buyout_currency" ~ '^[A-Z]{3}$'
      OR ("book_series"."buyout_amount_minor" IS NULL AND "book_series"."buyout_currency" IS NULL)),
	CONSTRAINT "book_series_subscription" CHECK (("book_series"."subscription_amount_minor" IS NULL OR "book_series"."subscription_amount_minor" >= 0)
      AND ("book_series"."subscription_currency" IS NULL OR "book_series"."subscription_currency" ~ '^[A-Z]{3}$')
      AND ("book_series"."subscription_days" IS NULL OR "book_series"."subscription_days" > 0)),
	CONSTRAINT "book_series_member_price" CHECK (CASE WHEN "book_series"."separate_member_price"
      THEN "book_series"."access_mode" = 'paid' AND "book_series"."member_price_minor" IS NOT NULL AND "book_series"."member_price_minor" >= 0
        AND "book_series"."member_price_currency" IS NOT NULL AND "book_series"."member_price_currency" ~ '^[A-Z]{3}$'
      ELSE true END)
);
--> statement-breakpoint
CREATE TABLE "book_tags" (
	"book_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "book_tags_book_id_tag_id_pk" PRIMARY KEY("book_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "books" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"description" text DEFAULT '' NOT NULL,
	"cover_mode" "book_cover_mode" DEFAULT 'media' NOT NULL,
	"cover_media_id" uuid,
	"cover_generator_config" jsonb,
	"access_mode" "book_access_mode" DEFAULT 'free' NOT NULL,
	"pricing_mode" "book_pricing_mode" DEFAULT 'buyout' NOT NULL,
	"buyout_amount_minor" integer,
	"buyout_currency" text,
	"subscription_amount_minor" integer,
	"subscription_currency" text,
	"subscription_days" integer,
	"separate_member_price" boolean DEFAULT false NOT NULL,
	"member_price_minor" integer,
	"member_price_currency" text,
	"status" "book_status" DEFAULT 'draft' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"author_name" text NOT NULL,
	"author_user_id" uuid,
	"series_id" uuid,
	"series_order" integer,
	"serial_status" "book_serial_status" DEFAULT 'ongoing' NOT NULL,
	"free_chapter_count" integer DEFAULT 0 NOT NULL,
	"unified_free_chapters_enabled" boolean DEFAULT false NOT NULL,
	"unified_free_chapters" integer DEFAULT 0 NOT NULL,
	"free_chapters_by_tier" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"chapter_unlock_enabled" boolean DEFAULT false NOT NULL,
	"chapter_amount_minor" integer,
	"chapter_currency" text,
	"launch_trial_enabled" boolean DEFAULT false NOT NULL,
	"launch_trial_days" integer,
	"launch_trial_paragraphs" integer,
	"launch_trial_full_chapters" boolean DEFAULT false NOT NULL,
	"word_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "books_slug_unique" UNIQUE("slug"),
	CONSTRAINT "books_series_order_unique" UNIQUE("series_id","series_order"),
	CONSTRAINT "books_slug_title" CHECK ("books"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("books"."slug") <= 80 AND length(btrim("books"."title", E' \t\r\n')) > 0),
	CONSTRAINT "books_publication" CHECK ("books"."revision" >= 1 AND ("books"."status" <> 'published' OR "books"."published_at" IS NOT NULL)),
	CONSTRAINT "books_cover" CHECK ("books"."cover_mode" <> 'generator' OR ("books"."cover_generator_config" IS NOT NULL AND jsonb_typeof("books"."cover_generator_config") = 'object')),
	CONSTRAINT "books_prices" CHECK ("books"."buyout_amount_minor" IS NOT NULL AND "books"."buyout_currency" IS NOT NULL AND "books"."buyout_amount_minor" >= 0 AND "books"."buyout_currency" ~ '^[A-Z]{3}$'
      OR ("books"."buyout_amount_minor" IS NULL AND "books"."buyout_currency" IS NULL)),
	CONSTRAINT "books_subscription" CHECK (("books"."subscription_amount_minor" IS NULL OR "books"."subscription_amount_minor" >= 0)
      AND ("books"."subscription_currency" IS NULL OR "books"."subscription_currency" ~ '^[A-Z]{3}$')
      AND ("books"."subscription_days" IS NULL OR "books"."subscription_days" > 0)),
	CONSTRAINT "books_member_price" CHECK (CASE WHEN "books"."separate_member_price"
      THEN "books"."access_mode" = 'paid' AND "books"."member_price_minor" IS NOT NULL AND "books"."member_price_minor" >= 0
        AND "books"."member_price_currency" IS NOT NULL AND "books"."member_price_currency" ~ '^[A-Z]{3}$'
      ELSE true END),
	CONSTRAINT "books_series_order" CHECK (("books"."series_id" IS NULL) = ("books"."series_order" IS NULL) AND ("books"."series_order" IS NULL OR "books"."series_order" >= 0)),
	CONSTRAINT "books_counts" CHECK ("books"."word_count" >= 0 AND "books"."free_chapter_count" >= 0 AND "books"."unified_free_chapters" >= 0 AND jsonb_typeof("books"."free_chapters_by_tier") = 'object'),
	CONSTRAINT "books_launch_trial" CHECK (("books"."launch_trial_days" IS NULL OR "books"."launch_trial_days" > 0)
    AND ("books"."launch_trial_paragraphs" IS NULL OR "books"."launch_trial_paragraphs" BETWEEN 0 AND 40)
    AND (NOT "books"."launch_trial_enabled" OR ("books"."launch_trial_days" IS NOT NULL AND ("books"."launch_trial_paragraphs" IS NULL) = "books"."launch_trial_full_chapters"))),
	CONSTRAINT "books_chapter_price" CHECK (NOT "books"."chapter_unlock_enabled" OR ("books"."chapter_amount_minor" IS NOT NULL AND "books"."chapter_amount_minor" >= 0 AND "books"."chapter_currency" IS NOT NULL AND "books"."chapter_currency" ~ '^[A-Z]{3}$'))
);
--> statement-breakpoint
CREATE TABLE "reading_shelf_items" (
	"shelf_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "reading_shelf_items_shelf_id_book_id_pk" PRIMARY KEY("shelf_id","book_id"),
	CONSTRAINT "reading_shelf_items_order_unique" UNIQUE("shelf_id","sort_order"),
	CONSTRAINT "reading_shelf_items_order" CHECK ("reading_shelf_items"."sort_order" >= 0)
);
--> statement-breakpoint
CREATE TABLE "reading_shelves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"source_mode" text DEFAULT 'manual' NOT NULL,
	"category_id" uuid,
	"series_id" uuid,
	"item_limit" integer DEFAULT 12 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_shelves_valid" CHECK (length(btrim("reading_shelves"."title", E' \t\r\n')) > 0 AND "reading_shelves"."item_limit" BETWEEN 1 AND 48 AND "reading_shelves"."revision" >= 1 AND "reading_shelves"."sort_order" >= 0),
	CONSTRAINT "reading_shelves_source" CHECK ("reading_shelves"."source_mode" IN ('manual','category','series','latest')
    AND ("reading_shelves"."source_mode" = 'category') = ("reading_shelves"."category_id" IS NOT NULL)
    AND ("reading_shelves"."source_mode" = 'series') = ("reading_shelves"."series_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "comments" DROP CONSTRAINT "comments_exactly_one_target";--> statement-breakpoint
ALTER TABLE "reading_products" DROP CONSTRAINT "reading_products_amount_positive";--> statement-breakpoint
ALTER TABLE "reading_products" DROP CONSTRAINT "reading_products_target";--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "book_id" uuid;--> statement-breakpoint
ALTER TABLE "reading_orders" ADD COLUMN "request_key" uuid;--> statement-breakpoint
ALTER TABLE "reading_orders" ADD COLUMN "book_context_id" uuid;--> statement-breakpoint
ALTER TABLE "reading_products" ADD COLUMN "book_id" uuid;--> statement-breakpoint
ALTER TABLE "reading_products" ADD COLUMN "book_series_id" uuid;--> statement-breakpoint
ALTER TABLE "reading_products" ADD COLUMN "book_chapter_id" uuid;--> statement-breakpoint
ALTER TABLE "book_acts" ADD CONSTRAINT "book_acts_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_categories" ADD CONSTRAINT "book_categories_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_categories" ADD CONSTRAINT "book_categories_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_chapter_progress" ADD CONSTRAINT "book_chapter_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_chapter_progress" ADD CONSTRAINT "book_chapter_progress_chapter_fk" FOREIGN KEY ("book_id","chapter_id") REFERENCES "public"."book_chapters"("book_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_chapters" ADD CONSTRAINT "book_chapters_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_chapters" ADD CONSTRAINT "book_chapters_act_fk" FOREIGN KEY ("book_id","act_id") REFERENCES "public"."book_acts"("book_id","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "book_editor_drafts" ADD CONSTRAINT "book_editor_drafts_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_editor_drafts" ADD CONSTRAINT "book_editor_drafts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_follows" ADD CONSTRAINT "book_follows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_follows" ADD CONSTRAINT "book_follows_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_follows" ADD CONSTRAINT "book_follows_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_highlight_segments" ADD CONSTRAINT "book_highlight_segments_highlight_id_book_highlights_id_fk" FOREIGN KEY ("highlight_id") REFERENCES "public"."book_highlights"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_highlights" ADD CONSTRAINT "book_highlights_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_highlights" ADD CONSTRAINT "book_highlights_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_highlights" ADD CONSTRAINT "book_highlights_chapter_fk" FOREIGN KEY ("book_id","chapter_id") REFERENCES "public"."book_chapters"("book_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_reading_progress" ADD CONSTRAINT "book_reading_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_reading_progress" ADD CONSTRAINT "book_reading_progress_chapter_fk" FOREIGN KEY ("book_id","chapter_id") REFERENCES "public"."book_chapters"("book_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_review_meta" ADD CONSTRAINT "book_review_meta_comment_id_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series" ADD CONSTRAINT "book_series_cover_media_id_media_id_fk" FOREIGN KEY ("cover_media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series" ADD CONSTRAINT "book_series_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_tags" ADD CONSTRAINT "book_tags_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_tags" ADD CONSTRAINT "book_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_cover_media_id_media_id_fk" FOREIGN KEY ("cover_media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_shelf_items" ADD CONSTRAINT "reading_shelf_items_shelf_id_reading_shelves_id_fk" FOREIGN KEY ("shelf_id") REFERENCES "public"."reading_shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_shelf_items" ADD CONSTRAINT "reading_shelf_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_shelves" ADD CONSTRAINT "reading_shelves_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_shelves" ADD CONSTRAINT "reading_shelves_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_categories_category_idx" ON "book_categories" USING btree ("category_id","book_id");--> statement-breakpoint
CREATE INDEX "book_chapter_progress_user_book_idx" ON "book_chapter_progress" USING btree ("user_id","book_id");--> statement-breakpoint
CREATE INDEX "book_chapter_progress_chapter_idx" ON "book_chapter_progress" USING btree ("book_id","chapter_id");--> statement-breakpoint
CREATE INDEX "book_chapters_public_idx" ON "book_chapters" USING btree ("book_id","status","act_id","sort_order","id");--> statement-breakpoint
CREATE UNIQUE INDEX "book_follows_book_unique" ON "book_follows" USING btree ("user_id","book_id") WHERE "book_follows"."book_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "book_follows_series_unique" ON "book_follows" USING btree ("user_id","series_id") WHERE "book_follows"."series_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "book_follows_book_idx" ON "book_follows" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "book_follows_series_idx" ON "book_follows" USING btree ("series_id");--> statement-breakpoint
CREATE INDEX "book_follows_recent_idx" ON "book_follows" USING btree ("user_id","created_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "book_highlights_current_idx" ON "book_highlights" USING btree ("user_id","book_id","chapter_id","chapter_revision","id");--> statement-breakpoint
CREATE INDEX "book_highlights_recent_idx" ON "book_highlights" USING btree ("user_id","updated_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "book_highlights_chapter_idx" ON "book_highlights" USING btree ("book_id","chapter_id");--> statement-breakpoint
CREATE INDEX "book_reading_progress_recent_idx" ON "book_reading_progress" USING btree ("user_id","updated_at" DESC NULLS LAST,"book_id");--> statement-breakpoint
CREATE INDEX "book_reading_progress_chapter_idx" ON "book_reading_progress" USING btree ("book_id","chapter_id");--> statement-breakpoint
CREATE INDEX "book_series_public_idx" ON "book_series" USING btree ("status","published_at","id");--> statement-breakpoint
CREATE INDEX "book_series_cover_idx" ON "book_series" USING btree ("cover_media_id");--> statement-breakpoint
CREATE INDEX "book_series_creator_idx" ON "book_series" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "book_tags_tag_idx" ON "book_tags" USING btree ("tag_id","book_id");--> statement-breakpoint
CREATE INDEX "books_public_idx" ON "books" USING btree ("status","updated_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "books_cover_idx" ON "books" USING btree ("cover_media_id");--> statement-breakpoint
CREATE INDEX "books_author_idx" ON "books" USING btree ("author_user_id");--> statement-breakpoint
CREATE INDEX "books_creator_idx" ON "books" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "reading_shelf_items_book_idx" ON "reading_shelf_items" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "reading_shelves_public_idx" ON "reading_shelves" USING btree ("enabled","sort_order","id");--> statement-breakpoint
CREATE INDEX "reading_shelves_category_idx" ON "reading_shelves" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "reading_shelves_series_idx" ON "reading_shelves" USING btree ("series_id");--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_orders" ADD CONSTRAINT "reading_orders_book_context_id_books_id_fk" FOREIGN KEY ("book_context_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_products" ADD CONSTRAINT "reading_products_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_products" ADD CONSTRAINT "reading_products_book_series_id_book_series_id_fk" FOREIGN KEY ("book_series_id") REFERENCES "public"."book_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_products" ADD CONSTRAINT "reading_products_book_chapter_id_book_chapters_id_fk" FOREIGN KEY ("book_chapter_id") REFERENCES "public"."book_chapters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comments_book_public_idx" ON "comments" USING btree ("book_id","status","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "comments"."book_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "comments_book_user_unique" ON "comments" USING btree ("book_id","user_id") WHERE "comments"."book_id" IS NOT NULL AND "comments"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "reading_orders_request_unique" ON "reading_orders" USING btree ("user_id","request_key") WHERE "reading_orders"."request_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "reading_orders_book_context_idx" ON "reading_orders" USING btree ("book_context_id");--> statement-breakpoint
CREATE INDEX "reading_products_book_idx" ON "reading_products" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "reading_products_book_series_idx" ON "reading_products" USING btree ("book_series_id");--> statement-breakpoint
CREATE INDEX "reading_products_book_chapter_idx" ON "reading_products" USING btree ("book_chapter_id");--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_book_review_valid" CHECK ("comments"."book_id" IS NULL OR ("comments"."depth" = 0 AND "comments"."parent_id" IS NULL
      AND "comments"."status" <> 'whisper' AND ("comments"."user_id" IS NOT NULL OR "comments"."author_deleted")
      AND length(btrim("comments"."content")) BETWEEN 1 AND 500));--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_exactly_one_target" CHECK (num_nonnulls("comments"."article_id", "comments"."moment_id", "comments"."essay_id", "comments"."book_id") = 1);--> statement-breakpoint
ALTER TABLE "reading_products" ADD CONSTRAINT "reading_products_amount_positive" CHECK ("reading_products"."amount_minor" > 0 OR ("reading_products"."amount_minor" = 0 AND "reading_products"."kind"::text IN ('book', 'book_series', 'book_chapter')));--> statement-breakpoint
ALTER TABLE "reading_products" ADD CONSTRAINT "reading_products_target" CHECK (
    (num_nonnulls("reading_products"."book_id", "reading_products"."book_series_id", "reading_products"."book_chapter_id") = 0 AND (
    ("reading_products"."kind" = 'membership' AND "reading_products"."membership_tier_id" IS NOT NULL AND "reading_products"."article_id" IS NULL AND "reading_products"."column_id" IS NULL AND "reading_products"."download_card_key" IS NULL AND ("reading_products"."duration_days" IS NULL OR "reading_products"."duration_days" > 0))
    OR ("reading_products"."kind" = 'article' AND "reading_products"."membership_tier_id" IS NULL AND "reading_products"."article_id" IS NOT NULL AND "reading_products"."column_id" IS NULL AND "reading_products"."download_card_key" IS NULL AND "reading_products"."duration_days" IS NULL)
    OR ("reading_products"."kind" = 'column' AND "reading_products"."membership_tier_id" IS NULL AND "reading_products"."article_id" IS NULL AND "reading_products"."column_id" IS NOT NULL AND "reading_products"."download_card_key" IS NULL AND "reading_products"."duration_days" > 0 AND "reading_products"."duration_days" IS NOT NULL)
    OR ("reading_products"."kind"::text = 'download_card' AND "reading_products"."membership_tier_id" IS NULL AND "reading_products"."article_id" IS NOT NULL AND "reading_products"."column_id" IS NULL AND "reading_products"."download_card_key" IS NOT NULL AND char_length("reading_products"."download_card_key") > 0 AND "reading_products"."duration_days" IS NULL)))
    OR (num_nonnulls("reading_products"."article_id", "reading_products"."column_id", "reading_products"."membership_tier_id", "reading_products"."download_card_key") = 0
      AND num_nonnulls("reading_products"."book_id", "reading_products"."book_series_id", "reading_products"."book_chapter_id") = 1
      AND (("reading_products"."kind"::text = 'book' AND "reading_products"."book_id" IS NOT NULL)
        OR ("reading_products"."kind"::text = 'book_series' AND "reading_products"."book_series_id" IS NOT NULL)
        OR ("reading_products"."kind"::text = 'book_chapter' AND "reading_products"."book_chapter_id" IS NOT NULL AND "reading_products"."duration_days" IS NULL))
      AND ("reading_products"."duration_days" IS NULL OR "reading_products"."duration_days" > 0)));
--> statement-breakpoint
CREATE FUNCTION check_book_review_pair() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  old_id uuid;
  new_id uuid;
  target_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'comments' THEN
    IF TG_OP <> 'INSERT' THEN
      old_id := OLD.id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      new_id := NEW.id;
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      old_id := OLD.comment_id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      new_id := NEW.comment_id;
    END IF;
  END IF;

  FOR target_id IN SELECT DISTINCT item FROM unnest(ARRAY[old_id, new_id]) AS ids(item)
    WHERE item IS NOT NULL
  LOOP
    IF EXISTS (SELECT 1 FROM public.comments WHERE id = target_id AND book_id IS NOT NULL)
      <> EXISTS (SELECT 1 FROM public.book_review_meta WHERE comment_id = target_id)
    THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Invalid book review pair',
        CONSTRAINT = 'book_review_pair';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER comments_book_review_pair
AFTER INSERT OR UPDATE OR DELETE ON comments
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_book_review_pair();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER book_review_meta_pair
AFTER INSERT OR UPDATE OR DELETE ON book_review_meta
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_book_review_pair();
