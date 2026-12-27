ALTER TABLE "users" ALTER COLUMN "sso_id" SET DATA TYPE uuid USING "sso_id"::uuid;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "sso_id" SET DEFAULT gen_random_uuid();
