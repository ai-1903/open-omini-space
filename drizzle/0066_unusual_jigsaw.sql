ALTER TABLE "email_verifications" ADD COLUMN "email_enc" text; -- 邮箱密文与盲索引 --> statement-breakpoint
ALTER TABLE "email_verifications" ADD COLUMN "email_index" text; -- 邮箱密文与盲索引 --> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_enc" text; -- 邮箱密文与盲索引 --> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_index" text; -- 邮箱密文与盲索引 --> statement-breakpoint
CREATE INDEX "email_verifications_email_index_idx" ON "email_verifications" USING btree ("email_index"); -- 邮箱密文与盲索引 --> statement-breakpoint
CREATE UNIQUE INDEX "users_email_index_unique" ON "users" USING btree ("email_index") WHERE "users"."email_index" IS NOT NULL;