CREATE TABLE "gallery_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"media_id" uuid NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"taken_at" timestamp with time zone,
	"camera_make" text,
	"camera_model" text,
	"lens_model" text,
	"focal_length_mm" real,
	"aperture" real,
	"exposure_time" text,
	"iso" integer,
	"gps_latitude" real,
	"gps_longitude" real,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"blur_url" text,
	"thumb_url" text NOT NULL,
	"medium_url" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gallery_photos_dimensions_positive" CHECK ("gallery_photos"."width" > 0 and "gallery_photos"."height" > 0)
);
--> statement-breakpoint
ALTER TABLE "gallery_photos" ADD CONSTRAINT "gallery_photos_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gallery_photos_media_unique" ON "gallery_photos" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "gallery_photos_created_at_idx" ON "gallery_photos" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "gallery_photos_taken_at_idx" ON "gallery_photos" USING btree ("taken_at");