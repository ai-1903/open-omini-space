CREATE TYPE "public"."identity_webauthn_ceremony" AS ENUM('registration', 'authentication');--> statement-breakpoint
CREATE TABLE "identity_recovery_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_totp_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"secret_encrypted" text NOT NULL,
	"algorithm" text DEFAULT 'SHA1' NOT NULL,
	"digits" integer DEFAULT 6 NOT NULL,
	"period_seconds" integer DEFAULT 30 NOT NULL,
	"confirmed_at" timestamp with time zone,
	"last_used_step" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "identity_totp_credentials_algorithm_not_blank" CHECK (length(btrim("identity_totp_credentials"."algorithm", E' \t\r\n')) > 0),
	CONSTRAINT "identity_totp_credentials_digits_range" CHECK ("identity_totp_credentials"."digits" BETWEEN 6 AND 8),
	CONSTRAINT "identity_totp_credentials_period_positive" CHECK ("identity_totp_credentials"."period_seconds" > 0),
	CONSTRAINT "identity_totp_credentials_secret_prefixed" CHECK ("identity_totp_credentials"."secret_encrypted" LIKE 'enc:v1:%')
);
--> statement-breakpoint
CREATE TABLE "identity_webauthn_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"challenge" text NOT NULL,
	"ceremony" "identity_webauthn_ceremony" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_webauthn_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"credential_id" text NOT NULL,
	"public_key" text NOT NULL,
	"counter" bigint DEFAULT 0 NOT NULL,
	"transports" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"name" text NOT NULL,
	"aaguid" text,
	"device_type" text NOT NULL,
	"backed_up" boolean DEFAULT false NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "identity_webauthn_credentials_name_not_blank" CHECK (length(btrim("identity_webauthn_credentials"."name", E' \t\r\n')) > 0),
	CONSTRAINT "identity_webauthn_credentials_transports_is_array" CHECK (jsonb_typeof("identity_webauthn_credentials"."transports") = 'array'),
	CONSTRAINT "identity_webauthn_credentials_device_type_known" CHECK ("identity_webauthn_credentials"."device_type" IN ('singleDevice', 'multiDevice')),
	CONSTRAINT "identity_webauthn_credentials_counter_not_negative" CHECK ("identity_webauthn_credentials"."counter" >= 0)
);
--> statement-breakpoint
ALTER TABLE "identity_recovery_codes" ADD CONSTRAINT "identity_recovery_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_totp_credentials" ADD CONSTRAINT "identity_totp_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_webauthn_challenges" ADD CONSTRAINT "identity_webauthn_challenges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_webauthn_credentials" ADD CONSTRAINT "identity_webauthn_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "identity_recovery_codes_hash_unique" ON "identity_recovery_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "identity_recovery_codes_user_idx" ON "identity_recovery_codes" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_totp_credentials_user_unique" ON "identity_totp_credentials" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_webauthn_challenges_challenge_unique" ON "identity_webauthn_challenges" USING btree ("challenge");--> statement-breakpoint
CREATE INDEX "identity_webauthn_challenges_lookup_idx" ON "identity_webauthn_challenges" USING btree ("user_id","ceremony");--> statement-breakpoint
CREATE INDEX "identity_webauthn_challenges_expires_idx" ON "identity_webauthn_challenges" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_webauthn_credentials_credential_unique" ON "identity_webauthn_credentials" USING btree ("credential_id");--> statement-breakpoint
CREATE INDEX "identity_webauthn_credentials_user_idx" ON "identity_webauthn_credentials" USING btree ("user_id");