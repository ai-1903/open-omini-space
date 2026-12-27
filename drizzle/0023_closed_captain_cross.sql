ALTER TABLE "articles" DROP CONSTRAINT "articles_title_not_blank";--> statement-breakpoint
ALTER TABLE "articles" DROP CONSTRAINT "articles_content_not_blank";--> statement-breakpoint
ALTER TABLE "categories" DROP CONSTRAINT "categories_name_not_blank";--> statement-breakpoint
ALTER TABLE "comments" DROP CONSTRAINT "comments_content_not_blank";--> statement-breakpoint
ALTER TABLE "comments" DROP CONSTRAINT "comments_author_name_not_blank";--> statement-breakpoint
ALTER TABLE "tags" DROP CONSTRAINT "tags_name_not_blank";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_username_not_blank";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_email_not_blank";--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_title_not_blank" CHECK (length(btrim("articles"."title", E' \t\r\n')) > 0);--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_content_not_blank" CHECK (length(btrim("articles"."content", E' \t\r\n')) > 0);--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_name_not_blank" CHECK (length(btrim("categories"."name", E' \t\r\n')) > 0);--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_content_not_blank" CHECK (length(btrim("comments"."content", E' \t\r\n')) > 0);--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_name_not_blank" CHECK (length(btrim("comments"."author_name", E' \t\r\n')) > 0);--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_name_not_blank" CHECK (length(btrim("tags"."name", E' \t\r\n')) > 0);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_username_not_blank" CHECK (length(btrim("users"."username", E' \t\r\n')) > 0);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_email_not_blank" CHECK (length(btrim("users"."email", E' \t\r\n')) > 0);