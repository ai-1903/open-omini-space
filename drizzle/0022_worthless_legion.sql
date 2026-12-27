ALTER TABLE "comments" DROP CONSTRAINT "comments_exactly_one_target";--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "moment_id" uuid;--> statement-breakpoint
ALTER TABLE "moments" ADD COLUMN "view_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "moments" ADD COLUMN "like_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_moment_id_moments_id_fk" FOREIGN KEY ("moment_id") REFERENCES "public"."moments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comments_moment_created_idx" ON "comments" USING btree ("moment_id","created_at");--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_exactly_one_target" CHECK (num_nonnulls("comments"."article_id", "comments"."moment_id") = 1);