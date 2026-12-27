CREATE TABLE "membership_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"badge_label" text NOT NULL,
	"badge_tone" text DEFAULT 'default' NOT NULL,
	"badge_icon" text DEFAULT 'crown' NOT NULL,
	"badge_color" text DEFAULT '#eab308' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"benefits" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"member_pay_percent" integer,
	"disclose_in_identity_center" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_tiers_slug_unique" UNIQUE("slug"),
	CONSTRAINT "membership_tiers_slug_valid" CHECK ("membership_tiers"."slug" ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
	CONSTRAINT "membership_tiers_badge_tone_valid" CHECK ("membership_tiers"."badge_tone" IN ('default', 'blue', 'gold', 'purple')),
	CONSTRAINT "membership_tiers_badge_icon_valid" CHECK ("membership_tiers"."badge_icon" IN ('none', 'crown', 'sparkles', 'shield', 'star', 'gem', 'award', 'zap', 'flame', 'heart')),
	CONSTRAINT "membership_tiers_badge_color_valid" CHECK ("membership_tiers"."badge_color" ~ '^#[0-9a-fA-F]{6}$'),
	CONSTRAINT "membership_tiers_pay_percent_valid" CHECK ("membership_tiers"."member_pay_percent" IS NULL OR "membership_tiers"."member_pay_percent" BETWEEN 0 AND 100),
	CONSTRAINT "membership_tiers_badge_label_valid" CHECK (char_length("membership_tiers"."badge_label") BETWEEN 1 AND 16),
	CONSTRAINT "membership_tiers_benefits_valid" CHECK (jsonb_typeof("membership_tiers"."benefits") = 'array'
    AND NOT jsonb_path_exists("membership_tiers"."benefits", '$[*] ? (@.type() != "string")'))
);
--> statement-breakpoint
ALTER TABLE "reading_products" ADD COLUMN "membership_tier_id" uuid;--> statement-breakpoint
ALTER TABLE "reading_products" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reading_products" ADD CONSTRAINT "reading_products_membership_tier_id_membership_tiers_id_fk" FOREIGN KEY ("membership_tier_id") REFERENCES "public"."membership_tiers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reading_grants_product_idx" ON "reading_grants" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "reading_orders_product_idx" ON "reading_orders" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "reading_orders_user_created_idx" ON "reading_orders" USING btree ("user_id","created_at","id");--> statement-breakpoint
CREATE INDEX "reading_products_tier_idx" ON "reading_products" USING btree ("membership_tier_id");--> statement-breakpoint
INSERT INTO "membership_tiers" ("slug", "name", "badge_label", "disclose_in_identity_center")
SELECT 'default', '站点会员', '会员', false
WHERE EXISTS (SELECT 1 FROM "reading_products" WHERE "kind" = 'membership');
--> statement-breakpoint
UPDATE "reading_products"
SET "membership_tier_id" = (SELECT "id" FROM "membership_tiers" WHERE "slug" = 'default')
WHERE "kind" = 'membership';
--> statement-breakpoint
ALTER TABLE "reading_products" DROP CONSTRAINT "reading_products_target";
--> statement-breakpoint
ALTER TABLE "reading_products" ADD CONSTRAINT "reading_products_target" CHECK (
    ("reading_products"."kind" = 'membership' AND "reading_products"."membership_tier_id" IS NOT NULL AND "reading_products"."article_id" IS NULL AND "reading_products"."column_id" IS NULL AND ("reading_products"."duration_days" IS NULL OR "reading_products"."duration_days" > 0))
    OR ("reading_products"."kind" = 'article' AND "reading_products"."membership_tier_id" IS NULL AND "reading_products"."article_id" IS NOT NULL AND "reading_products"."column_id" IS NULL AND "reading_products"."duration_days" IS NULL)
    OR ("reading_products"."kind" = 'column' AND "reading_products"."membership_tier_id" IS NULL AND "reading_products"."article_id" IS NULL AND "reading_products"."column_id" IS NOT NULL AND "reading_products"."duration_days" > 0 AND "reading_products"."duration_days" IS NOT NULL));
