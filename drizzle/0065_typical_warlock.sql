ALTER TABLE "users" ADD COLUMN "signature_enc" text; -- 用户档案密文列 --> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gender_enc" text; -- 用户档案密文列 --> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gender_custom_enc" text; -- 用户档案密文列 --> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "website_name_enc" text; -- 用户档案密文列 --> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "website_url_enc" text; -- 用户档案密文列 --> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "github_username_enc" text; -- 用户档案密文列 --> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "discord_id_enc" text;