ALTER TABLE "essay_topics" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "essay_topics" ADD COLUMN "introduce" text;--> statement-breakpoint
ALTER TABLE "essay_topics" ADD COLUMN "icon" text;