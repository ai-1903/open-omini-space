ALTER TYPE "public"."travel_transport_kind" ADD VALUE 'ship';--> statement-breakpoint
ALTER TYPE "public"."travel_transport_kind" ADD VALUE 'driving';--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "transport_kind" "travel_transport_kind";--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "carrier" text;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "departure" text;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "arrival" text;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "depart_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "arrive_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "gateway" text;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "logo" text;--> statement-breakpoint
ALTER TABLE "travel_tracks" ADD COLUMN "ticket_background" text;--> statement-breakpoint
ALTER TABLE "travel_witnesses" DROP COLUMN "seat";