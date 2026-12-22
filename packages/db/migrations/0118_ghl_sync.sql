-- Ongoing sync from a business's own GHL sub-account (feature A4): the owner's switch and the worker's cursor and last
-- run on the connection, the catch-up cursor for WhatsApp conversations GHL's workflow did not report, and the GHL
-- contact (with its last pipeline place) on each lead.
ALTER TABLE "ghl_connections" ADD COLUMN "sync" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ghl_connections" ADD COLUMN "synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ghl_connections" ADD COLUMN "sync_state" jsonb;--> statement-breakpoint
ALTER TABLE "ghl_connections" ADD COLUMN "chats_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "ghl_contact_id" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "ghl_stage" text;--> statement-breakpoint
CREATE UNIQUE INDEX "leads_org_ghl" ON "leads" USING btree ("organization_id","ghl_contact_id") WHERE ghl_contact_id is not null;--> statement-breakpoint
-- Signed-in users read the switch and the last run like the other columns (the token stays out of reach).
grant select (sync, synced_at, sync_state, chats_checked_at) on ghl_connections to authenticated;
--> statement-breakpoint
-- Leads the smart import brought in kept their GHL contact in `details`: they carry it as a column now (when no
-- other lead of the school has the same contact), so the sync follows their pipeline stage.
update leads l set ghl_contact_id = l.details ->> 'ghlContactId'
where l.ghl_contact_id is null and nullif(l.details ->> 'ghlContactId', '') is not null
  and not exists (select 1 from leads o where o.organization_id = l.organization_id and o.id <> l.id
                  and o.details ->> 'ghlContactId' = l.details ->> 'ghlContactId');
