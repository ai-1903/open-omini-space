CREATE TABLE "search_plugin_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"kind" text,
	"title" text,
	"body" text DEFAULT '' NOT NULL,
	"url" text NOT NULL,
	"cover" text,
	"locked" boolean DEFAULT false NOT NULL,
	"scope" text DEFAULT 'editor' NOT NULL,
	"published_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "search_plugin_documents_source_external_id_key" UNIQUE("source","external_id")
);
--> statement-breakpoint
CREATE INDEX "search_plugin_documents_scope_idx" ON "search_plugin_documents" USING btree ("scope");