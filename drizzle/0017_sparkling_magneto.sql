CREATE TYPE "public"."comment_status" AS ENUM('pending', 'approved', 'whisper', 'locked');--> statement-breakpoint
CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid,
	"parent_id" uuid,
	"root_id" uuid NOT NULL,
	"depth" integer DEFAULT 0 NOT NULL,
	"status" "comment_status" DEFAULT 'pending' NOT NULL,
	"user_id" uuid,
	"author_name" text NOT NULL,
	"author_email" text,
	"author_url" text,
	"content" text NOT NULL,
	"moderator_note" text,
	"moderated_at" timestamp with time zone,
	"moderated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comments_id_root_unique" UNIQUE("id","root_id"),
	CONSTRAINT "comments_exactly_one_target" CHECK (num_nonnulls("comments"."article_id") = 1),
	CONSTRAINT "comments_content_not_blank" CHECK (length(btrim("comments"."content")) > 0),
	CONSTRAINT "comments_author_name_not_blank" CHECK (length(btrim("comments"."author_name")) > 0),
	CONSTRAINT "comments_anonymous_has_email" CHECK ("comments"."user_id" IS NOT NULL
          OR ("comments"."author_email" IS NOT NULL
              AND length(btrim("comments"."author_email")) > 0)),
	CONSTRAINT "comments_depth_matches_parent" CHECK (("comments"."parent_id" IS NULL AND "comments"."depth" = 0)
          OR ("comments"."parent_id" IS NOT NULL AND "comments"."depth" > 0)),
	CONSTRAINT "comments_root_is_self_for_roots" CHECK (("comments"."parent_id" IS NULL AND "comments"."root_id" = "comments"."id")
          OR ("comments"."parent_id" IS NOT NULL AND "comments"."root_id" <> "comments"."id")),
	CONSTRAINT "comments_whisper_is_root" CHECK ("comments"."status" <> 'whisper' OR "comments"."parent_id" IS NULL)
);
--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_root_id_comments_id_fk" FOREIGN KEY ("root_id") REFERENCES "public"."comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_moderated_by_users_id_fk" FOREIGN KEY ("moderated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_parent_same_thread" FOREIGN KEY ("parent_id","root_id") REFERENCES "public"."comments"("id","root_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comments_article_created_idx" ON "comments" USING btree ("article_id","created_at");--> statement-breakpoint
CREATE INDEX "comments_status_created_idx" ON "comments" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "comments_root_idx" ON "comments" USING btree ("root_id");--> statement-breakpoint
CREATE INDEX "comments_parent_idx" ON "comments" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "comments_user_idx" ON "comments" USING btree ("user_id");