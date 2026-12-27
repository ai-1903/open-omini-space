CREATE TYPE "public"."identity_client_status" AS ENUM('active', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."identity_client_type" AS ENUM('confidential', 'public');--> statement-breakpoint
CREATE TYPE "public"."identity_interkey_direction" AS ENUM('inbound', 'outbound');--> statement-breakpoint
CREATE TYPE "public"."identity_interkey_status" AS ENUM('active', 'disabled', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."identity_product_status" AS ENUM('active', 'archived');--> statement-breakpoint
CREATE TYPE "public"."identity_token_kind" AS ENUM('access', 'refresh', 'id');--> statement-breakpoint
CREATE TABLE "identity_authorization_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code_hash" text NOT NULL,
	"client_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"redirect_uri" text NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"code_challenge" text,
	"code_challenge_method" text,
	"nonce" text,
	"auth_time" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_hash" text,
	"name" text NOT NULL,
	"description" text,
	"logo_url" text,
	"allowed_origins" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"redirect_uris" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allowed_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"client_type" "identity_client_type" DEFAULT 'confidential' NOT NULL,
	"status" "identity_client_status" DEFAULT 'active' NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "identity_clients_name_not_blank" CHECK (length(btrim("identity_clients"."name", E' \t\r\n')) > 0),
	CONSTRAINT "identity_clients_origins_is_array" CHECK (jsonb_typeof("identity_clients"."allowed_origins") = 'array'),
	CONSTRAINT "identity_clients_redirect_uris_is_array" CHECK (jsonb_typeof("identity_clients"."redirect_uris") = 'array'),
	CONSTRAINT "identity_clients_scopes_is_array" CHECK (jsonb_typeof("identity_clients"."allowed_scopes") = 'array'),
	CONSTRAINT "identity_clients_secret_matches_type" CHECK (("identity_clients"."client_type" = 'public') = ("identity_clients"."client_secret_hash" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "identity_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "identity_consents_scopes_is_array" CHECK (jsonb_typeof("identity_consents"."scopes") = 'array')
);
--> statement-breakpoint
CREATE TABLE "identity_interkeys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"key_id" text NOT NULL,
	"secret_hash" text NOT NULL,
	"direction" "identity_interkey_direction" NOT NULL,
	"remote_issuer" text,
	"is_self" boolean DEFAULT false NOT NULL,
	"status" "identity_interkey_status" DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"rotated_from_id" uuid,
	"key_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "identity_interkeys_label_not_blank" CHECK (length(btrim("identity_interkeys"."label", E' \t\r\n')) > 0),
	CONSTRAINT "identity_interkeys_remote_matches_direction" CHECK (("identity_interkeys"."direction" = 'outbound') = ("identity_interkeys"."remote_issuer" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "identity_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"remote_issuer" text NOT NULL,
	"remote_subject" text NOT NULL,
	"metadata" jsonb,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login_at" timestamp with time zone,
	CONSTRAINT "identity_links_issuer_not_blank" CHECK (length(btrim("identity_links"."remote_issuer", E' \t\r\n')) > 0),
	CONSTRAINT "identity_links_subject_not_blank" CHECK (length(btrim("identity_links"."remote_subject", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "identity_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"logo_url" text,
	"status" "identity_product_status" DEFAULT 'active' NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "identity_products_slug_not_blank" CHECK (length(btrim("identity_products"."slug", E' \t\r\n')) > 0),
	CONSTRAINT "identity_products_name_not_blank" CHECK (length(btrim("identity_products"."name", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "identity_rate_limits" (
	"bucket_key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "identity_rate_limits_pk" PRIMARY KEY("bucket_key","window_start"),
	CONSTRAINT "identity_rate_limits_bucket_not_blank" CHECK (length(btrim("identity_rate_limits"."bucket_key", E' \t\r\n')) > 0)
);
--> statement-breakpoint
CREATE TABLE "identity_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"kind" "identity_token_kind" NOT NULL,
	"client_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"parent_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"metadata" jsonb,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "identity_tokens_revocation_consistent" CHECK (("identity_tokens"."revoked_at" IS NULL) = ("identity_tokens"."revoked_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "binding_deadline" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "identity_authorization_codes" ADD CONSTRAINT "identity_authorization_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_clients" ADD CONSTRAINT "identity_clients_product_id_identity_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."identity_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_clients" ADD CONSTRAINT "identity_clients_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_consents" ADD CONSTRAINT "identity_consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_links" ADD CONSTRAINT "identity_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_tokens" ADD CONSTRAINT "identity_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "identity_authorization_codes_code_hash_unique" ON "identity_authorization_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "identity_authorization_codes_expires_idx" ON "identity_authorization_codes" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "identity_authorization_codes_user_idx" ON "identity_authorization_codes" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_clients_client_id_unique" ON "identity_clients" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "identity_clients_product_idx" ON "identity_clients" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "identity_clients_status_idx" ON "identity_clients" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_consents_active_unique" ON "identity_consents" USING btree ("user_id","client_id") WHERE "identity_consents"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "identity_consents_user_idx" ON "identity_consents" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_interkeys_key_id_unique" ON "identity_interkeys" USING btree ("key_id");--> statement-breakpoint
CREATE INDEX "identity_interkeys_direction_idx" ON "identity_interkeys" USING btree ("direction");--> statement-breakpoint
CREATE INDEX "identity_interkeys_status_idx" ON "identity_interkeys" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_links_remote_unique" ON "identity_links" USING btree ("remote_issuer","remote_subject");--> statement-breakpoint
CREATE INDEX "identity_links_user_idx" ON "identity_links" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_products_slug_unique" ON "identity_products" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_tokens_token_hash_unique" ON "identity_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "identity_tokens_user_idx" ON "identity_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "identity_tokens_client_idx" ON "identity_tokens" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "identity_tokens_expires_idx" ON "identity_tokens" USING btree ("expires_at");