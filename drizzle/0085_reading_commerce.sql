CREATE TYPE "public"."reading_product_kind" AS ENUM('membership', 'article', 'column');--> statement-breakpoint
CREATE TABLE "article_access_policies" (
	"article_id" uuid PRIMARY KEY NOT NULL,
	"lock_entire_article" boolean NOT NULL,
	"locked_positions" jsonb NOT NULL,
	"locked_cards" jsonb NOT NULL,
	"content_digest" text NOT NULL,
	"separate_member_price" boolean NOT NULL,
	"member_price_minor" integer,
	"member_price_currency" text,
	CONSTRAINT "article_access_member_price" CHECK (
    ("article_access_policies"."member_price_minor" IS NULL AND "article_access_policies"."member_price_currency" IS NULL)
    OR ("article_access_policies"."member_price_minor" IS NOT NULL AND "article_access_policies"."member_price_minor" >= 0
      AND "article_access_policies"."member_price_currency" IS NOT NULL AND "article_access_policies"."member_price_currency" ~ '^[A-Z]{3}$'))
);
--> statement-breakpoint
CREATE TABLE "reading_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"source" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "reading_grants_interval" CHECK ("reading_grants"."ends_at" IS NULL OR "reading_grants"."ends_at" > "reading_grants"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "reading_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"product_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"duration_days" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"payment_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_orders_payment_unique" UNIQUE("provider","payment_reference"),
	CONSTRAINT "reading_orders_status_valid" CHECK ("reading_orders"."status" IN ('pending', 'fulfilled', 'refunded')),
	CONSTRAINT "reading_orders_provider_valid" CHECK ("reading_orders"."provider" IN ('alipay', 'paypal')),
	CONSTRAINT "reading_orders_amount_valid" CHECK ("reading_orders"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "reading_pricing" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"member_pay_percent" integer NOT NULL,
	CONSTRAINT "reading_pricing_singleton" CHECK ("reading_pricing"."id" = 1),
	CONSTRAINT "reading_pricing_member_percent" CHECK ("reading_pricing"."member_pay_percent" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "reading_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "reading_product_kind" NOT NULL,
	"article_id" uuid,
	"column_id" uuid,
	"duration_days" integer,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "reading_products_amount_positive" CHECK ("reading_products"."amount_minor" > 0),
	CONSTRAINT "reading_products_currency" CHECK ("reading_products"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "reading_products_target" CHECK (
    ("reading_products"."kind" = 'membership' AND "reading_products"."article_id" IS NULL AND "reading_products"."column_id" IS NULL AND "reading_products"."duration_days" > 0 AND "reading_products"."duration_days" IS NOT NULL)
    OR ("reading_products"."kind" = 'article' AND "reading_products"."article_id" IS NOT NULL AND "reading_products"."column_id" IS NULL AND "reading_products"."duration_days" IS NULL)
    OR ("reading_products"."kind" = 'column' AND "reading_products"."article_id" IS NULL AND "reading_products"."column_id" IS NOT NULL AND "reading_products"."duration_days" > 0 AND "reading_products"."duration_days" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "article_access_policies" ADD CONSTRAINT "article_access_policies_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_grants" ADD CONSTRAINT "reading_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_grants" ADD CONSTRAINT "reading_grants_product_id_reading_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."reading_products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_orders" ADD CONSTRAINT "reading_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_orders" ADD CONSTRAINT "reading_orders_product_id_reading_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."reading_products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_products" ADD CONSTRAINT "reading_products_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_products" ADD CONSTRAINT "reading_products_column_id_article_columns_id_fk" FOREIGN KEY ("column_id") REFERENCES "public"."article_columns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reading_grants_source_unique" ON "reading_grants" USING btree ("source");--> statement-breakpoint
CREATE INDEX "reading_grants_user_idx" ON "reading_grants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "reading_orders_user_idx" ON "reading_orders" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "reading_products_article_idx" ON "reading_products" USING btree ("article_id");--> statement-breakpoint
CREATE INDEX "reading_products_column_idx" ON "reading_products" USING btree ("column_id");