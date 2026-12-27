CREATE TYPE "public"."article_column_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TABLE "article_column_entries" (
	"column_id" uuid NOT NULL,
	"article_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "article_column_entries_column_id_article_id_pk" PRIMARY KEY("column_id","article_id"),
	CONSTRAINT "article_column_entries_position_unique" UNIQUE("column_id","position"),
	CONSTRAINT "article_column_entries_position_nonnegative" CHECK ("article_column_entries"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "article_columns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"cover_url" text,
	"status" "article_column_status" DEFAULT 'draft' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "article_columns_revision_positive" CHECK ("article_columns"."revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "article_column_entries" ADD CONSTRAINT "article_column_entries_column_id_article_columns_id_fk" FOREIGN KEY ("column_id") REFERENCES "public"."article_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_column_entries" ADD CONSTRAINT "article_column_entries_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "article_column_entries_article_idx" ON "article_column_entries" USING btree ("article_id");--> statement-breakpoint
CREATE UNIQUE INDEX "article_columns_slug_unique" ON "article_columns" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "article_columns_status_slug_idx" ON "article_columns" USING btree ("status","slug");