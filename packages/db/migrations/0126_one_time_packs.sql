-- Packs bought on their own, paid at once by card on the platform's payment page (Pit 2026-12-26: "everyone can buy
-- what they want as a separate product, paid once, also without a saved card"). A pack waits for its payment and
-- counts only once the processor confirmed it; nothing goes on a monthly invoice any more. Two kinds: more questions
-- for the owner's assistant (plans.copilot_pack_*) and more AI actions for the month (plans.ai_pack_*).
ALTER TABLE "plans" ADD COLUMN "ai_pack_actions" integer;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "ai_pack_price_agorot" integer;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "ai_pack_max" smallint;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_ai_pack_check" CHECK ((ai_pack_actions is null) = (ai_pack_price_agorot is null) and coalesce(ai_pack_actions, 1) > 0 and coalesce(ai_pack_price_agorot, 1) > 0 and coalesce(ai_pack_max, 1) > 0);--> statement-breakpoint
ALTER TABLE "copilot_packs" DROP CONSTRAINT "copilot_packs_amounts_check";--> statement-breakpoint
ALTER TABLE "copilot_packs" ALTER COLUMN "questions" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "kind" text DEFAULT 'questions' NOT NULL;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "actions" integer;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "payment_id" text;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "paid_agorot" integer;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "failure" text;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "document_number" text;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD COLUMN "document_url" text;--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD CONSTRAINT "copilot_packs_kind_check" CHECK (kind in ('questions', 'actions'));--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD CONSTRAINT "copilot_packs_status_check" CHECK (status in ('pending', 'paid', 'failed'));--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD CONSTRAINT "copilot_packs_amounts_check" CHECK (price_agorot > 0 and coalesce(micros, 0) >= 0 and case kind when 'questions' then questions > 0 and actions is null else actions > 0 and questions is null end);--> statement-breakpoint
ALTER TABLE "copilot_packs" ADD CONSTRAINT "copilot_packs_paid_check" CHECK ((status = 'paid') = (paid_at is not null) and (status <> 'paid' or paid_agorot = price_agorot));--> statement-breakpoint
-- The month's limits read the paid packs of a period.
CREATE INDEX "copilot_packs_paid" ON "copilot_packs" USING btree ("organization_id","kind","period") WHERE status = 'paid';
--> statement-breakpoint
-- A pack is filled from the school's plan and starts waiting for its payment. Paid up front, it needs no saved card,
-- standing order or invoice: only a plan that offers it, a school that is still served, and the platform's database
-- (a school on its own database reads its limits there). At most the plan's packs a month, counting those paid and
-- those still on the payment page from the last hour.
create or replace function app.copilot_pack_fill() returns trigger
  language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s org_subscriptions%rowtype;
  p plans%rowtype;
  bought int;
  most int;
begin
  perform pg_advisory_xact_lock(hashtext('copilot_pack:' || new.organization_id::text));
  select * into s from org_subscriptions where organization_id = new.organization_id;
  if not found then raise exception 'copilot pack: no subscription' using errcode = 'check_violation'; end if;
  select * into p from plans where code = s.plan_code;
  if (new.kind = 'questions' and p.copilot_pack_questions is null)
     or (new.kind = 'actions' and p.ai_pack_actions is null) then
    raise exception 'copilot pack: the plan offers none' using errcode = 'check_violation';
  end if;
  if s.status in ('suspended', 'cancelled')
     or exists (select 1 from tenant_databases d where d.organization_id = new.organization_id) then
    raise exception 'copilot pack: the school is not served' using errcode = 'check_violation';
  end if;
  new.period := (date_trunc('month', now() at time zone 'Asia/Jerusalem'))::date;
  select count(*) into bought from copilot_packs
    where organization_id = new.organization_id and kind = new.kind and period = new.period
      and (status = 'paid' or (status = 'pending' and created_at > now() - interval '1 hour'));
  most := case new.kind when 'questions' then coalesce(p.copilot_pack_max, 1) else coalesce(p.ai_pack_max, 1) end;
  if bought >= most then
    raise exception 'copilot pack: the month''s packs are bought' using errcode = 'check_violation';
  end if;
  if new.kind = 'questions' then
    new.questions := p.copilot_pack_questions;
    new.micros := p.copilot_pack_micros;
    new.actions := null;
    new.price_agorot := p.copilot_pack_price_agorot;
  else
    new.questions := null;
    new.micros := null;
    new.actions := p.ai_pack_actions;
    new.price_agorot := p.ai_pack_price_agorot;
  end if;
  new.status := 'pending';
  new.invoice_id := null;
  new.external_id := null;
  new.payment_id := null;
  new.paid_agorot := null;
  new.paid_at := null;
  new.failure := null;
  new.document_number := null;
  new.document_url := null;
  new.created_at := now();
  return new;
end $$;
--> statement-breakpoint
-- The owner notes the payment page she was sent to; only the processor's verified callback (the owner connection)
-- marks a pack paid. The worker writes the receipt's number.
grant update (external_id) on copilot_packs to authenticated;
--> statement-breakpoint
create policy copilot_packs_note on copilot_packs for update to authenticated
  using (organization_id = (select app.current_org()) and (select app.is_owner()) and status = 'pending')
  with check (organization_id = (select app.current_org()) and status = 'pending');
--> statement-breakpoint
revoke update on copilot_packs from rswim_system;
--> statement-breakpoint
grant update (document_number, document_url) on copilot_packs to rswim_system;
