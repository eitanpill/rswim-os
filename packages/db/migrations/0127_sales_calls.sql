-- The sales page's main button books a short call with the platform's team (Pit 2026-12-28): a visitor leaves a name
-- and a phone first and only then picks a time in the team's calendar, so whoever stops before picking a time is not
-- lost. These are the platform's own leads (school owners who may buy), not a school's: no organization, nobody but the
-- platform's admins reads them, and a visitor adds one only through public.request_sales_call.
CREATE TABLE "sales_call_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"school" text,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_call_requests_size_check" CHECK (char_length("sales_call_requests"."name") between 2 and 80 and char_length("sales_call_requests"."phone") between 8 and 20 and char_length(coalesce("sales_call_requests"."school", '')) <= 120 and char_length(coalesce("sales_call_requests"."source", '')) <= 200)
);
--> statement-breakpoint
CREATE INDEX "sales_call_requests_created" ON "sales_call_requests" USING btree ("created_at");--> statement-breakpoint
alter table sales_call_requests enable row level security;--> statement-breakpoint
revoke all on sales_call_requests from anon, authenticated, rswim_system;--> statement-breakpoint
grant select on sales_call_requests to authenticated;--> statement-breakpoint
create policy sales_call_requests_platform on sales_call_requests for select to authenticated
  using (app.is_platform_admin());--> statement-breakpoint
create or replace function public.request_sales_call(p_name text, p_phone text, p_school text, p_source text)
returns uuid
language sql volatile security definer set search_path = public, pg_temp as $$
  insert into sales_call_requests (name, phone, school, source)
  values (btrim(p_name), btrim(p_phone), nullif(btrim(coalesce(p_school, '')), ''), nullif(btrim(coalesce(p_source, '')), ''))
  returning id
$$;
--> statement-breakpoint
revoke all on function public.request_sales_call(text, text, text, text) from public;--> statement-breakpoint
grant execute on function public.request_sales_call(text, text, text, text) to anon, authenticated;
