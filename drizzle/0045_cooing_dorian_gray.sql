CREATE TYPE "public"."content_format" AS ENUM('markdown', 'lexical');--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "content_format" "content_format" DEFAULT 'markdown' NOT NULL;--> statement-breakpoint
ALTER TABLE "essay_topics" ADD COLUMN "introduce_format" "content_format" DEFAULT 'markdown' NOT NULL;--> statement-breakpoint
ALTER TABLE "essays" ADD COLUMN "content_format" "content_format" DEFAULT 'markdown' NOT NULL;--> statement-breakpoint
ALTER TABLE "live_text_parts" ADD COLUMN "content_format" "content_format" DEFAULT 'markdown' NOT NULL;