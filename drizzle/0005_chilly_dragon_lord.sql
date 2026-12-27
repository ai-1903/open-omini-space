CREATE TYPE "public"."setting_exposure" AS ENUM('system', 'private', 'protected', 'public');--> statement-breakpoint
ALTER TABLE "site_settings" ADD COLUMN "exposure" "setting_exposure" DEFAULT 'private' NOT NULL;--> statement-breakpoint
CREATE INDEX "site_settings_exposure_idx" ON "site_settings" USING btree ("exposure");
--> statement-breakpoint
-- Backfill, hand-written. drizzle-kit cannot infer intent here: it sees one
-- column disappear and another appear, and would otherwise prompt whether this
-- is a rename. Splitting the change into two migrations (add here, drop in
-- 0006) lets the data move across in between, and means a failure in 0006
-- leaves the old column and all the data intact.
--
-- `system.initialized` and `admin.maintenanceNote` were `is_public = false` but
-- are internal plumbing rather than merely dashboard-only, so they land in
-- `system`. Everything else follows the old boolean.
UPDATE "site_settings" SET "exposure" = CASE
  WHEN "key" IN ('admin.maintenanceNote', 'system.initialized') THEN 'system'::"setting_exposure"
  WHEN "is_public" THEN 'public'::"setting_exposure"
  ELSE 'private'::"setting_exposure"
END;--> statement-breakpoint
-- `category` used to be derived from the key prefix, which filed `site.title`
-- under a category called "site" that no longer exists now that grouping comes
-- from the registry. Bring existing rows in line so the two agree immediately
-- rather than only after each setting is next saved. Unknown keys keep what
-- they have — custom settings from the developer options are not enumerated.
UPDATE "site_settings" SET "category" = CASE "key"
  WHEN 'site.title' THEN 'general'
  WHEN 'site.tagline' THEN 'general'
  WHEN 'site.description' THEN 'general'
  WHEN 'site.footerNote' THEN 'general'
  WHEN 'posts.perPage' THEN 'posts'
  WHEN 'posts.showExcerpts' THEN 'posts'
  WHEN 'appearance.background' THEN 'admin'
  WHEN 'admin.maintenanceNote' THEN 'admin'
  WHEN 'system.initialized' THEN 'developer'
  ELSE "category"
END;
