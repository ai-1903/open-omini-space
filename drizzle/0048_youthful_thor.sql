ALTER TABLE "comments" DROP CONSTRAINT "comments_anonymous_has_email";--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "author_deleted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_anonymous_has_email" CHECK ("comments"."user_id" IS NOT NULL
          OR "comments"."author_deleted"
          OR ("comments"."author_email" IS NOT NULL
              AND length(btrim("comments"."author_email")) > 0));