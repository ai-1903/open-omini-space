CREATE TYPE "public"."article_license" AS ENUM('none', 'all-rights-reserved', 'cc-by', 'cc-by-sa', 'cc-by-nc', 'cc-by-nd', 'cc-by-nc-sa', 'cc-by-nc-nd', 'apache-2.0', 'public-domain');--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "license" "article_license" DEFAULT 'none' NOT NULL;--> statement-breakpoint
UPDATE "articles" SET "license" = 'cc-by-nc-sa' WHERE "show_license";