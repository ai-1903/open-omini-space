ALTER TABLE "reading_orders" ADD COLUMN "upgrade_credit_applied" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reading_orders" ADD COLUMN "upgrade_cutoffs" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "reading_products" ADD COLUMN "recommended" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reading_products" ADD COLUMN "callout_text" text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE "reading_orders"
SET "upgrade_credit_applied" = true
WHERE "upgrade_grant_id" IS NOT NULL;
