CREATE TABLE "bot_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'suggest' NOT NULL,
	"families" boolean DEFAULT true NOT NULL,
	"leads" boolean DEFAULT false NOT NULL,
	"personal_reviewed_at" timestamp with time zone,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bot_settings_mode_check" CHECK (mode in ('off', 'suggest', 'live'))
);
--> statement-breakpoint
ALTER TABLE "bot_settings" ADD CONSTRAINT "bot_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- The bot's settings (bot settings screen): every member and the tenant's worker read them (they decide whether a
-- bot answers and whether its words wait as a suggestion); only the owner changes them.
alter table bot_settings enable row level security;
--> statement-breakpoint
grant select, insert, update, delete on bot_settings to authenticated, rswim_system;
--> statement-breakpoint
create policy bot_settings_read on bot_settings for select to authenticated, rswim_system
  using (organization_id = (select app.current_org()));
--> statement-breakpoint
create policy bot_settings_owner on bot_settings for all to authenticated, rswim_system
  using (organization_id = (select app.current_org()) and (select app.is_owner()))
  with check (organization_id = (select app.current_org()) and (select app.is_owner()));
--> statement-breakpoint
create trigger set_updated_at before update on bot_settings for each row execute function app.set_updated_at();
--> statement-breakpoint
create trigger audit_row after insert or update or delete on bot_settings for each row execute function app.audit_row();
