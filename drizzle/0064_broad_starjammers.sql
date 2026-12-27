CREATE TYPE "public"."media_source" AS ENUM('upload', 'external'); -- 媒体来源枚举 --> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "source" "media_source" DEFAULT 'upload' NOT NULL;