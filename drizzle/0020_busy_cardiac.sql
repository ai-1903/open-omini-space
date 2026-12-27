CREATE TYPE "public"."moment_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TABLE "moment_media" (
	"moment_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "moment_media_moment_id_media_id_pk" PRIMARY KEY("moment_id","media_id")
);
--> statement-breakpoint
CREATE TABLE "moments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"content" text NOT NULL,
	"status" "moment_status" DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"link_card" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "moments_content_not_blank" CHECK (length(btrim("moments"."content")) > 0),
	CONSTRAINT "moments_published_at_consistent_with_status" CHECK (("moments"."status" = 'published' AND "moments"."published_at" IS NOT NULL)
          OR ("moments"."status" = 'draft' AND "moments"."published_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "moment_media" ADD CONSTRAINT "moment_media_moment_id_moments_id_fk" FOREIGN KEY ("moment_id") REFERENCES "public"."moments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moment_media" ADD CONSTRAINT "moment_media_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "moment_media_media_idx" ON "moment_media" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "moments_status_published_at_idx" ON "moments" USING btree ("status","published_at");--> statement-breakpoint
CREATE INDEX "moments_updated_at_idx" ON "moments" USING btree ("updated_at");