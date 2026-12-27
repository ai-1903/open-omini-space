ALTER TABLE "identity_interkeys" DROP CONSTRAINT "identity_interkeys_inbound_hashes";--> statement-breakpoint
ALTER TABLE "identity_interkeys" DROP CONSTRAINT "identity_interkeys_outbound_encrypts";--> statement-breakpoint
ALTER TABLE "identity_interkeys" ADD CONSTRAINT "identity_interkeys_secret_matches_direction" CHECK ((
        ("identity_interkeys"."direction" = 'inbound'  AND "identity_interkeys"."secret_hash" IS NOT NULL AND "identity_interkeys"."secret_encrypted" IS NULL)
        OR
        ("identity_interkeys"."direction" = 'outbound' AND "identity_interkeys"."secret_encrypted" IS NOT NULL AND "identity_interkeys"."secret_hash" IS NULL)
      ));