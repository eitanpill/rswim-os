-- The platform bills schools through standing orders the owner opens herself in Morning (Green Invoice), one link per
-- plan (its fixed monthly price), while the platform has no processor of its own. `plans.standing_order_url` is that
-- plan's link, set by a platform admin on /platform. On the school: the plan whose standing order a platform admin
-- confirmed in Morning (`standing_order_plan`, from `standing_order_since`), and the plan the owner said she opened one
-- for (`standing_order_reported_plan`, on `standing_order_reported_on`). A plan change leaves the old order in place
-- until the admin cancels it in Morning by hand: the console shows it.
ALTER TABLE "plans" ADD COLUMN "standing_order_url" text;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_standing_order_url_check" CHECK (standing_order_url ~ '^https://[^\s]+$');--> statement-breakpoint
ALTER TABLE "org_subscriptions" ADD COLUMN "standing_order_plan" text;--> statement-breakpoint
ALTER TABLE "org_subscriptions" ADD COLUMN "standing_order_since" date;--> statement-breakpoint
ALTER TABLE "org_subscriptions" ADD COLUMN "standing_order_reported_plan" text;--> statement-breakpoint
ALTER TABLE "org_subscriptions" ADD COLUMN "standing_order_reported_on" date;--> statement-breakpoint
-- The owner tells the platform she opened the standing order for her current plan (the link of that plan).
create or replace function public.owner_report_standing_order() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s org_subscriptions;
begin
  s := app.assert_owner_subscription();
  if not exists (select 1 from plans where code = s.plan_code and standing_order_url is not null) then
    raise exception 'platform.errors.noStandingOrderLink' using errcode = 'RSW01';
  end if;
  update org_subscriptions
    set standing_order_reported_plan = s.plan_code,
        standing_order_reported_on = (now() at time zone 'Asia/Jerusalem')::date
    where organization_id = s.organization_id;
end $$;
--> statement-breakpoint
revoke execute on function public.owner_report_standing_order() from public, anon;--> statement-breakpoint
grant execute on function public.owner_report_standing_order() to authenticated;
