-- More questions for the owner's assistant when the month's run out (Pit 2026-12-23): a plan offers a pack (questions,
-- the cost it may add, its price, at most so many a month); a pack bought this month raises this month's limit and is
-- charged on the next month's invoice with the plan.
ALTER TABLE "plans" ADD COLUMN "copilot_pack_questions" integer;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "copilot_pack_micros" bigint;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "copilot_pack_price_agorot" integer;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "copilot_pack_max" smallint;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_copilot_pack_check" CHECK ((copilot_pack_questions is null) = (copilot_pack_price_agorot is null) and coalesce(copilot_pack_questions, 1) > 0 and coalesce(copilot_pack_micros, 0) >= 0 and coalesce(copilot_pack_price_agorot, 1) > 0 and coalesce(copilot_pack_max, 1) > 0);--> statement-breakpoint
ALTER TABLE "platform_invoices" ADD COLUMN "packs_agorot" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_packs_check" CHECK (packs_agorot >= 0 and packs_agorot <= amount_agorot);--> statement-breakpoint
CREATE TABLE "copilot_packs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"period" date NOT NULL,
	"questions" integer NOT NULL,
	"micros" bigint,
	"price_agorot" integer NOT NULL,
	"bought_by" uuid NOT NULL,
	"invoice_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_packs_org_id" UNIQUE("organization_id","id"),
	CONSTRAINT "copilot_packs_amounts_check" CHECK (questions > 0 and price_agorot > 0 and coalesce(micros, 0) >= 0)
);
--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD CONSTRAINT "copilot_packs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD CONSTRAINT "copilot_packs_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."platform_invoices"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "copilot_packs_period" ON "copilot_packs" USING btree ("organization_id","period");--> statement-breakpoint
-- A pack is filled from the school's plan and refused unless we charge the school by its saved card ourselves: a
-- Morning standing order charges a fixed sum, a school that pays by hand pays what it is told, a trial, a school
-- behind on payment or leaving has no next invoice, and a school on its own database is billed from the platform's.
create or replace function app.copilot_pack_fill() returns trigger
  language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s org_subscriptions%rowtype;
  p plans%rowtype;
  bought int;
begin
  perform pg_advisory_xact_lock(hashtext('copilot_pack:' || new.organization_id::text));
  select * into s from org_subscriptions where organization_id = new.organization_id;
  if not found then raise exception 'copilot pack: no subscription' using errcode = 'check_violation'; end if;
  select * into p from plans where code = s.plan_code;
  if p.copilot_pack_questions is null then
    raise exception 'copilot pack: the plan offers none' using errcode = 'check_violation';
  end if;
  if s.status <> 'active' or s.cancels_on is not null or s.mandate_id is null
     or 'manual_billing' = any(s.extras) or p.standing_order_url is not null
     or exists (select 1 from tenant_databases d where d.organization_id = new.organization_id) then
    raise exception 'copilot pack: the school is not charged by card' using errcode = 'check_violation';
  end if;
  new.period := (date_trunc('month', now() at time zone 'Asia/Jerusalem'))::date;
  select count(*) into bought from copilot_packs
    where organization_id = new.organization_id and period = new.period;
  if bought >= coalesce(p.copilot_pack_max, 1) then
    raise exception 'copilot pack: the month''s packs are bought' using errcode = 'check_violation';
  end if;
  new.questions := p.copilot_pack_questions;
  new.micros := p.copilot_pack_micros;
  new.price_agorot := p.copilot_pack_price_agorot;
  new.invoice_id := null;
  new.created_at := now();
  return new;
end $$;
--> statement-breakpoint
revoke all on function app.copilot_pack_fill() from public;
--> statement-breakpoint
create trigger copilot_pack_fill before insert on copilot_packs
  for each row execute function app.copilot_pack_fill();
--> statement-breakpoint
create trigger audit_row after insert or update or delete on copilot_packs
  for each row execute function app.audit_row();
--> statement-breakpoint
grant select, insert on copilot_packs to authenticated;
revoke update, delete on copilot_packs from authenticated;
--> statement-breakpoint
grant select, update on copilot_packs to rswim_system;
--> statement-breakpoint
-- The owner buys (and with the admins reads) the school's packs; the worker puts them on the invoice.
alter table copilot_packs enable row level security;
--> statement-breakpoint
create policy copilot_packs_read on copilot_packs for select to authenticated
  using ((organization_id = (select app.current_org()) and (select app.is_owner_or_admin()))
         or (select app.is_platform_admin()));
--> statement-breakpoint
create policy copilot_packs_buy on copilot_packs for insert to authenticated
  with check (organization_id = (select app.current_org()) and (select app.is_owner())
              and bought_by = (select app.current_user_id()) and invoice_id is null);
--> statement-breakpoint
create policy copilot_packs_worker on copilot_packs for all to rswim_system
  using (organization_id = (select app.current_org()))
  with check (organization_id = (select app.current_org()));
