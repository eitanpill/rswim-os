-- The smart import from GHL (feature A2): leads it brings in carry the source "ghl", its Claude reading is its own AI
-- feature, and a connection writes nothing back to GHL unless the owner turns that on.
ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_feature_check";--> statement-breakpoint
ALTER TABLE "leads" DROP CONSTRAINT "leads_source_check";--> statement-breakpoint
ALTER TABLE "ghl_connections" ADD COLUMN "write_back" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_feature_check" CHECK (feature in ('copilot', 'parent_bot', 'triage', 'insights', 'import_columns', 'import_contacts'));--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_source_check" CHECK (source in ('whatsapp', 'join_link', 'instagram', 'facebook', 'google', 'website', 'referral', 'hotel', 'walk_in', 'phone', 'ghl', 'other'));--> statement-breakpoint
-- The owner's choice whether changes here go back to GHL (feature A2); signed-in users read it like the other columns.
grant select (write_back) on ghl_connections to authenticated;
