-- The smart import (the brain reads the old system): Claude reading every sheet of an upload is its own AI feature.
ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_feature_check";--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_feature_check" CHECK (feature in ('copilot', 'parent_bot', 'triage', 'insights', 'import_columns', 'import_contacts', 'import_sheets'));