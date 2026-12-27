CREATE TYPE "public"."travel_witness_target_kind" AS ENUM('article', 'moment', 'essay');--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "target_kind" "travel_witness_target_kind";--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "target_id" uuid;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "match_tags" text;