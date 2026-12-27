ALTER TABLE "identity_clients" ADD COLUMN IF NOT EXISTS "authorization_security_mode" text DEFAULT 'enhanced' NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "identity_clients" ADD CONSTRAINT "identity_clients_auth_security_mode_valid" CHECK ("identity_clients"."authorization_security_mode" IN ('enhanced', 'standard'));
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "identity_clients" ADD CONSTRAINT "identity_clients_standard_mode_requires_confidential" CHECK ("identity_clients"."authorization_security_mode" = 'enhanced' OR "identity_clients"."client_type" = 'confidential');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
