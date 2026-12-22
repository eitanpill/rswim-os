-- Leads brought over from Arbox (one-click import, stage 3) carry their own source.
ALTER TABLE "leads" DROP CONSTRAINT "leads_source_check";--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_source_check" CHECK (source in ('whatsapp', 'join_link', 'instagram', 'facebook', 'google', 'website', 'referral', 'hotel', 'walk_in', 'phone', 'ghl', 'arbox', 'other'));
