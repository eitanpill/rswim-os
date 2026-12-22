CREATE TABLE "import_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"enc_key" "bytea" NOT NULL,
	"key_hint" text NOT NULL,
	"summary" jsonb,
	"checked_at" timestamp with time zone,
	"check_error" text,
	"connected_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_connections_org_id" UNIQUE("organization_id","id"),
	CONSTRAINT "import_connections_org_provider" UNIQUE("organization_id","provider"),
	CONSTRAINT "import_connections_provider_check" CHECK (provider in ('arbox')),
	CONSTRAINT "import_connections_status_check" CHECK (status in ('connected', 'failed', 'disconnected'))
);
--> statement-breakpoint
ALTER TABLE "import_connections" ADD CONSTRAINT "import_connections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Another system the business connects so the smart import reads it directly (Arbox first). It belongs to the owner,
-- like the processor: enc_key is out of signed-in users' reach (column grants below), and only the owner opens it,
-- through app.import_connection_key(), to read the system for an import. The office and managers see whether one
-- is connected and what the last check found, never the key.
create trigger set_updated_at before update on import_connections
  for each row execute function app.set_updated_at();--> statement-breakpoint
create trigger audit_row after insert or update or delete on import_connections
  for each row execute function app.audit_row();--> statement-breakpoint
grant select, insert, update, delete on import_connections to rswim_system;--> statement-breakpoint
grant insert, update, delete on import_connections to authenticated;--> statement-breakpoint
grant select (id, organization_id, provider, status, key_hint, summary, checked_at, check_error, connected_by,
              created_at, updated_at)
  on import_connections to authenticated;--> statement-breakpoint
alter table import_connections enable row level security;--> statement-breakpoint
create policy import_connections_owner on import_connections for all to authenticated, rswim_system
  using (organization_id = (select app.current_org()) and (select app.is_owner()))
  with check (organization_id = (select app.current_org()) and (select app.is_owner()));--> statement-breakpoint
create policy import_connections_office_read on import_connections for select to authenticated
  using (organization_id = (select app.current_org()) and (select app.is_owner_or_admin()));--> statement-breakpoint
-- The sealed key of one connected system, for the owner alone (the import runs in her request).
create or replace function app.import_connection_key(p_provider text) returns bytea
language sql stable security definer set search_path = public, pg_temp as $$
  select c.enc_key from import_connections c
  where c.organization_id = app.caller_org() and app.caller_is_owner()
    and c.provider = p_provider and c.status <> 'disconnected'
$$;
--> statement-breakpoint
revoke all on function app.import_connection_key(text) from public;--> statement-breakpoint
grant execute on function app.import_connection_key(text) to authenticated, rswim_system;
