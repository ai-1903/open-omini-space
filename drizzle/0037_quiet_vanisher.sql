CREATE TYPE "public"."essay_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TABLE "essay_topics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "essay_topics_name_not_blank" CHECK (length(btrim("essay_topics"."name", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "essays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"content" text NOT NULL,
	"status" "essay_status" DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"mood" text,
	"weather" text,
	"bookmark" boolean DEFAULT false NOT NULL,
	"topic_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "essays_title_not_blank" CHECK (length(btrim("essays"."title", E' \t\r\n')) > 0),
	CONSTRAINT "essays_content_not_blank" CHECK (length(btrim("essays"."content", E' \t\r\n')) > 0),
	CONSTRAINT "essays_published_at_consistent_with_status" CHECK (("essays"."status" = 'published' AND "essays"."published_at" IS NOT NULL)
          OR ("essays"."status" = 'draft' AND "essays"."published_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "essays" ADD CONSTRAINT "essays_topic_id_essay_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."essay_topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "essay_topics_slug_unique" ON "essay_topics" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "essay_topics_sort_idx" ON "essay_topics" USING btree ("sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "essays_slug_unique" ON "essays" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "essays_status_idx" ON "essays" USING btree ("status");--> statement-breakpoint
CREATE INDEX "essays_published_at_idx" ON "essays" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "essays_status_published_at_idx" ON "essays" USING btree ("status","published_at");--> statement-breakpoint
CREATE INDEX "essays_topic_idx" ON "essays" USING btree ("topic_id");