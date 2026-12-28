CREATE TABLE "app_manager_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"manager_id" uuid NOT NULL,
	"public_key" text NOT NULL,
	"pairing_code_hash" text NOT NULL,
	"endpoint_url" text NOT NULL,
	"status" text NOT NULL,
	"last_heartbeat_at" timestamp with time zone,
	"paired_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_manager_links_manager_id_unique" UNIQUE("manager_id"),
	CONSTRAINT "app_manager_links_public_key_unique" UNIQUE("public_key"),
	CONSTRAINT "app_manager_links_pairing_code_hash_unique" UNIQUE("pairing_code_hash"),
	CONSTRAINT "app_manager_links_status_check" CHECK ("app_manager_links"."status" in ('active', 'disconnected', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "app_page_templates" (
	"template_id" text PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"yaml_text" text NOT NULL,
	"content_hash" text NOT NULL,
	"entry_path" text NOT NULL,
	"status" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_page_templates_status_check" CHECK ("app_page_templates"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "app_rate_limits" (
	"bucket_key" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "app_rate_limits_count_check" CHECK ("app_rate_limits"."count" > 0)
);
--> statement-breakpoint
CREATE TABLE "installed_apps" (
	"app_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"source" text NOT NULL,
	"runtime_tier" text NOT NULL,
	"status" text NOT NULL,
	"manifest_hash" text NOT NULL,
	"public_key" text,
	"secret_hash" text,
	"allowed_domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"granted_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ipc_grants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dashboard_entry" jsonb,
	"public_namespace" text,
	"last_verified_at" timestamp with time zone,
	CONSTRAINT "installed_apps_public_key_unique" UNIQUE("public_key"),
	CONSTRAINT "installed_apps_public_namespace_unique" UNIQUE("public_namespace"),
	CONSTRAINT "installed_apps_source_check" CHECK ("installed_apps"."source" in ('store', 'developer', 'trust-domain', 'sideload')),
	CONSTRAINT "installed_apps_runtime_tier_check" CHECK ("installed_apps"."runtime_tier" in ('light', 'container')),
	CONSTRAINT "installed_apps_status_check" CHECK ("installed_apps"."status" in ('pending_authorization', 'active', 'suspended', 'revoked', 'uninstalled'))
);
--> statement-breakpoint
ALTER TABLE "app_page_templates" ADD CONSTRAINT "app_page_templates_app_id_installed_apps_app_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."installed_apps"("app_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_manager_links_active_unique" ON "app_manager_links" USING btree ("status") WHERE "app_manager_links"."status" = 'active';--> statement-breakpoint
CREATE INDEX "app_page_templates_app_idx" ON "app_page_templates" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "app_rate_limits_window_idx" ON "app_rate_limits" USING btree ("window_start");