CREATE TYPE "public"."keyring_status" AS ENUM('active', 'retired');--> statement-breakpoint
CREATE TYPE "public"."keyring_wrap_kind" AS ENUM('system', 'recovery');--> statement-breakpoint
CREATE TABLE "keyring_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"generation" integer NOT NULL,
	"key_id" text NOT NULL,
	"wrapped" text NOT NULL,
	"wrap_kind" "keyring_wrap_kind" NOT NULL,
	"wrapped_by" text NOT NULL,
	"status" "keyring_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "keyring_entries_name_not_blank" CHECK (length(btrim("keyring_entries"."name", E' \t\r\n')) > 0),
	CONSTRAINT "keyring_entries_key_id_not_blank" CHECK (length(btrim("keyring_entries"."key_id", E' \t\r\n')) > 0),
	CONSTRAINT "keyring_entries_wrapped_not_blank" CHECK (length(btrim("keyring_entries"."wrapped", E' \t\r\n')) > 0),
	CONSTRAINT "keyring_entries_wrapped_by_not_blank" CHECK (length(btrim("keyring_entries"."wrapped_by", E' \t\r\n')) > 0),
	CONSTRAINT "keyring_entries_generation_positive" CHECK ("keyring_entries"."generation" >= 1),
	CONSTRAINT "keyring_entries_retired_consistent" CHECK (("keyring_entries"."status" = 'retired') = ("keyring_entries"."retired_at" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "keyring_entries_wrap_unique" ON "keyring_entries" USING btree ("key_id","wrap_kind","wrapped_by");--> statement-breakpoint
CREATE INDEX "keyring_entries_name_idx" ON "keyring_entries" USING btree ("name","status");