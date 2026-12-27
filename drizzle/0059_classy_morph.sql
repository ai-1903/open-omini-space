ALTER TABLE "comments" DROP CONSTRAINT "comments_exactly_one_target";--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "essay_id" uuid;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_essay_id_essays_id_fk" FOREIGN KEY ("essay_id") REFERENCES "public"."essays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comments_essay_created_idx" ON "comments" USING btree ("essay_id","created_at");--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_exactly_one_target" CHECK (num_nonnulls("comments"."article_id", "comments"."moment_id", "comments"."essay_id") = 1);