CREATE TYPE "public"."user_gender" AS ENUM('male', 'female', 'undisclosed', 'self_described');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signature" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gender" "user_gender" DEFAULT 'undisclosed' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gender_custom" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "website_name" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "website_url" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "github_username" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "discord_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "username_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_signature_not_blank" CHECK ("users"."signature" IS NULL OR length(btrim("users"."signature")) > 0);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_signature_length" CHECK ("users"."signature" IS NULL OR char_length("users"."signature") <= 200);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_gender_custom_matches_gender" CHECK (("users"."gender" = 'self_described') = ("users"."gender_custom" IS NOT NULL AND btrim("users"."gender_custom") <> ''));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_website_pair_together" CHECK (("users"."website_name" IS NULL) = ("users"."website_url" IS NULL));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_website_name_not_blank" CHECK ("users"."website_name" IS NULL OR length(btrim("users"."website_name")) > 0);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_website_url_shape" CHECK ("users"."website_url" IS NULL OR "users"."website_url" ~ '^https?://[^[:space:]]+$');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_github_username_shape" CHECK ("users"."github_username" IS NULL OR "users"."github_username" ~ '^[A-Za-z0-9]([A-Za-z0-9-]{0,37}[A-Za-z0-9])?$');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_discord_id_shape" CHECK ("users"."discord_id" IS NULL OR "users"."discord_id" ~ '^[0-9]{17,20}$');