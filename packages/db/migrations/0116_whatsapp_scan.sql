-- The WhatsApp scan at setup: answers read from the business's own chats, and its two AI features.
ALTER TABLE "bot_knowledge" DROP CONSTRAINT "bot_knowledge_source_check";--> statement-breakpoint
ALTER TABLE "bot_knowledge" ADD CONSTRAINT "bot_knowledge_source_check" CHECK (source in ('office', 'learned', 'whatsapp'));--> statement-breakpoint
ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_feature_check";--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_feature_check" CHECK (feature in ('copilot', 'parent_bot', 'triage', 'insights', 'import_columns', 'import_contacts', 'import_sheets', 'whatsapp_scan', 'whatsapp_faq'));
