ALTER TABLE "membership_tiers" DROP CONSTRAINT "membership_tiers_badge_tone_valid";--> statement-breakpoint
ALTER TABLE "membership_tiers" ADD COLUMN "tier_level" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "reading_orders" ADD COLUMN "upgrade_grant_id" uuid;--> statement-breakpoint
ALTER TABLE "reading_orders" ADD COLUMN "upgrade_grant_original_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reading_pricing" ADD COLUMN "upgrade_pricing_policy" jsonb DEFAULT '{"mode":"prorated_diff","negativeDiffFloorPercent":70,"allowQueuedLowerTierCredit":false}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "reading_orders_upgrade_grant_idx" ON "reading_orders" USING btree ("upgrade_grant_id") WHERE "reading_orders"."upgrade_grant_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "membership_tiers" DROP COLUMN "badge_tone";--> statement-breakpoint
ALTER TABLE "membership_tiers" ADD CONSTRAINT "membership_tiers_level_positive" CHECK ("membership_tiers"."tier_level" >= 1);
