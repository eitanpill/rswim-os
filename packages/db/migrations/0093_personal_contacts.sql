CREATE TABLE "personal_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"phone_e164" text NOT NULL,
	"name" text,
	"import_run_id" uuid,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_contacts_org_id" UNIQUE("organization_id","id"),
	CONSTRAINT "personal_contacts_phone" UNIQUE("organization_id","phone_e164")
);
--> statement-breakpoint
ALTER TABLE "personal_contacts" ADD CONSTRAINT "personal_contacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- The owner's personal contacts: the office (owner and admins) manages them, and the tenant's worker reads them before
-- it stores an inbound message or lets a bot answer.
alter table personal_contacts enable row level security;
--> statement-breakpoint
grant select, insert, update, delete on personal_contacts to authenticated, rswim_system;
--> statement-breakpoint
create policy personal_contacts_office on personal_contacts for all to authenticated, rswim_system
  using (organization_id = (select app.current_org()) and (select app.is_owner_or_admin()))
  with check (organization_id = (select app.current_org()) and (select app.is_owner_or_admin()));
--> statement-breakpoint
create trigger set_updated_at before update on personal_contacts for each row execute function app.set_updated_at();
--> statement-breakpoint
create trigger audit_row after insert or update or delete on personal_contacts for each row execute function app.audit_row();
