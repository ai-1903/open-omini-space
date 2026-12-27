CREATE TYPE "public"."travel_transport_kind" AS ENUM('train', 'flight');--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "transport_kind" "travel_transport_kind";--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "carrier" text;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "departure" text;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "arrival" text;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "depart_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "arrive_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "seat" text;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "gateway" text;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "logo" text;--> statement-breakpoint
ALTER TABLE "travel_witnesses" ADD COLUMN "ticket_background" text;