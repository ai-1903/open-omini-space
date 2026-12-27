CREATE TYPE "public"."linker_reachability" AS ENUM('unknown', 'online', 'offline');--> statement-breakpoint
CREATE TYPE "public"."linker_review_status" AS ENUM('pending', 'approved', 'rejected', 'retired');--> statement-breakpoint
CREATE TYPE "public"."linker_rule_list" AS ENUM('allow', 'block');--> statement-breakpoint
CREATE TABLE "linker_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linker_categories_name_not_blank" CHECK (length(btrim("linker_categories"."name", E' \t\r\n')) > 0),
	CONSTRAINT "linker_categories_slug_not_blank" CHECK (length(btrim("linker_categories"."slug", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "linker_domain_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"list" "linker_rule_list" NOT NULL,
	"pattern" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linker_domain_rules_pattern_not_blank" CHECK (length(btrim("linker_domain_rules"."pattern", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "linker_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"icon_url" text,
	"accent_color" text,
	"category_id" uuid,
	"review_status" "linker_review_status" DEFAULT 'pending' NOT NULL,
	"is_visible" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"reachability" "linker_reachability" DEFAULT 'unknown' NOT NULL,
	"latency_ms" integer,
	"checked_at" timestamp with time zone,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linker_links_name_not_blank" CHECK (length(btrim("linker_links"."name", E' \t\r\n')) > 0),
	CONSTRAINT "linker_links_url_not_blank" CHECK (length(btrim("linker_links"."url", E' \t\r\n')) > 0),
	CONSTRAINT "linker_links_failures_non_negative" CHECK ("linker_links"."consecutive_failures" >= 0)
);
--> statement-breakpoint
ALTER TABLE "linker_links" ADD CONSTRAINT "linker_links_category_id_linker_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."linker_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "linker_categories_slug_unique" ON "linker_categories" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "linker_categories_sort_idx" ON "linker_categories" USING btree ("sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "linker_domain_rules_list_pattern_unique" ON "linker_domain_rules" USING btree ("list","pattern");--> statement-breakpoint
CREATE UNIQUE INDEX "linker_links_url_unique" ON "linker_links" USING btree ("url");--> statement-breakpoint
CREATE INDEX "linker_links_category_idx" ON "linker_links" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "linker_links_review_idx" ON "linker_links" USING btree ("review_status");--> statement-breakpoint
CREATE INDEX "linker_links_sort_idx" ON "linker_links" USING btree ("sort_order");--> statement-breakpoint
CREATE INDEX "linker_links_visible_idx" ON "linker_links" USING btree ("is_visible","review_status","sort_order");