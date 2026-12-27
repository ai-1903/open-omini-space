DROP INDEX "pages_slug_unique";--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "show_toc" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "is_homepage" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "pages_homepage_unique" ON "pages" USING btree ("is_homepage") WHERE "pages"."is_homepage" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "pages_slug_unique" ON "pages" USING btree ("slug") WHERE "pages"."is_homepage" = false;