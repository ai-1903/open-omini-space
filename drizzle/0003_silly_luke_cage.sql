ALTER TABLE "users" ALTER COLUMN "uid" SET START WITH 100000001;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "sso_id" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "sso_id" DROP DEFAULT;--> statement-breakpoint
ALTER SEQUENCE "users_uid_seq" RESTART WITH 100000001;
