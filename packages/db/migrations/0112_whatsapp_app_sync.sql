-- A number that stays on the WhatsApp Business phone app (coexistence) can hand over, once, its contacts and up to 180
-- days of its chats. They are kept apart from the inbox: no bot answers them, no lead opens from them, and only the
-- owner reads them, until she sorts them (the coming import from WhatsApp). `app_sync` on the connection remembers
-- what was asked of Meta and what came back.
CREATE TABLE "whatsapp_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"phone_e164" text NOT NULL,
	"from_business" boolean NOT NULL,
	"external_id" text NOT NULL,
	"body" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_history_org_id" UNIQUE("organization_id","id"),
	CONSTRAINT "whatsapp_history_external" UNIQUE("organization_id","external_id")
);
--> statement-breakpoint
CREATE TABLE "whatsapp_app_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"phone_e164" text NOT NULL,
	"full_name" text,
	"removed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_app_contacts_org_id" UNIQUE("organization_id","id"),
	CONSTRAINT "whatsapp_app_contacts_phone" UNIQUE("organization_id","phone_e164")
);
--> statement-breakpoint
ALTER TABLE "whatsapp_history" ADD CONSTRAINT "whatsapp_history_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_app_contacts" ADD CONSTRAINT "whatsapp_app_contacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_history_phone" ON "whatsapp_history" USING btree ("organization_id","phone_e164","sent_at");--> statement-breakpoint
alter table whatsapp_connections add column app_sync jsonb not null default '{}'::jsonb;
--> statement-breakpoint
grant select (app_sync) on whatsapp_connections to authenticated;
--> statement-breakpoint
alter table whatsapp_history enable row level security;
--> statement-breakpoint
alter table whatsapp_app_contacts enable row level security;
--> statement-breakpoint
grant select, insert, update, delete on whatsapp_history, whatsapp_app_contacts to authenticated, rswim_system;
--> statement-breakpoint
create policy whatsapp_history_owner on whatsapp_history for all to authenticated, rswim_system
  using (organization_id = (select app.current_org()) and (select app.is_owner()))
  with check (organization_id = (select app.current_org()) and (select app.is_owner()));
--> statement-breakpoint
create policy whatsapp_app_contacts_owner on whatsapp_app_contacts for all to authenticated, rswim_system
  using (organization_id = (select app.current_org()) and (select app.is_owner()))
  with check (organization_id = (select app.current_org()) and (select app.is_owner()));
--> statement-breakpoint
create trigger set_updated_at before update on whatsapp_app_contacts for each row execute function app.set_updated_at();
