-- Lead stages written back to the business's GHL pipeline (feature A4b): the owner's map of our stages to its
-- pipeline stages, and the switch. Both on the connection; nothing moves until the owner maps and turns it on.
ALTER TABLE "ghl_connections" ADD COLUMN "stage_map" jsonb;--> statement-breakpoint
ALTER TABLE "ghl_connections" ADD COLUMN "stage_push" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Signed-in users read the map and the switch like the other columns of the connection (the token stays out of reach).
grant select (stage_map, stage_push) on ghl_connections to authenticated;
