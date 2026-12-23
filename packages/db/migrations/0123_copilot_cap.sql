-- The owner's assistant has its own monthly limit per plan, on top of the school's AI allowance: how many questions
-- (one row of ai_usage with feature 'copilot' each) and how much they may cost the platform, in millionths of a dollar.
-- null = no limit of its own. The plan rows are written by the production seed on every release.
ALTER TABLE "plans" ADD COLUMN "copilot_monthly_questions" integer;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "copilot_monthly_micros" bigint;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_copilot_questions_check" CHECK ("plans"."copilot_monthly_questions" >= 0);--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_copilot_micros_check" CHECK ("plans"."copilot_monthly_micros" >= 0);
--> statement-breakpoint
-- The price list on the landing page names the assistant's questions a month where the plan limits them.
drop function public.public_plans();
--> statement-breakpoint
create function public.public_plans()
returns table (code text, name_he text, name_en text, price_agorot integer, max_students integer,
               max_staff integer, max_venues integer, features text[], trial_days smallint,
               copilot_monthly_questions integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.code, p.name_he, p.name_en, p.price_agorot, p.max_students, p.max_staff, p.max_venues, p.features,
         p.trial_days, p.copilot_monthly_questions
  from plans p where p.active order by p.sort_order, p.price_agorot
$$;
--> statement-breakpoint
revoke execute on function public.public_plans() from public;
--> statement-breakpoint
grant execute on function public.public_plans() to anon, authenticated;
