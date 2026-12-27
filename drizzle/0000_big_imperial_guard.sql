CREATE TABLE "app_meta" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"environment" text DEFAULT 'local' NOT NULL,
	"note" text,
	"provisioned_at" timestamp with time zone DEFAULT now() NOT NULL
);
