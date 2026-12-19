-- The setup our team runs for every new school (the master doc's "הקמה לבית ספר חדש"): what each school already has,
-- for the platform console to tick the steps off by itself. Counts come from the platform's database, like
-- platform_schools(); the owner's email lets the admin send her the list of what to send us.
create or replace function public.platform_school_setup()
returns table (
  organization_id uuid, owner_email text, households bigint, class_groups bigint, placed bigint,
  price_lists bigint, health_form boolean, instructors bigint, pending_invites bigint, payments text,
  whatsapp boolean, bot_mode text, opted_in bigint, parents bigint, subscription text
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  if not app.is_platform_admin() then raise exception 'common.errors.forbidden' using errcode = 'RSW01'; end if;
  return query
  select o.id,
         (select u.email::text from memberships m join auth.users u on u.id = m.user_id
           where m.organization_id = o.id and m.role = 'owner' and m.status = 'active'
           order by m.created_at limit 1),
         (select count(*) from households x where x.organization_id = o.id),
         (select count(*) from class_templates x where x.organization_id = o.id and x.status = 'active'),
         (select count(distinct x.student_id) from enrollments x
           where x.organization_id = o.id and x.status = 'active'
             and (x.ends_on is null or x.ends_on > (now() at time zone 'Asia/Jerusalem')::date)),
         (select count(*) from price_lists x where x.organization_id = o.id and x.status = 'published'),
         exists (select 1 from form_templates x where x.organization_id = o.id
                  and x.kind = 'health_declaration' and x.published_at is not null),
         (select count(*) from memberships x where x.organization_id = o.id and x.role = 'instructor'
           and x.status = 'active'),
         (select count(*) from staff_invites x where x.organization_id = o.id and x.accepted_at is null
           and x.revoked_at is null and x.expires_at > now()),
         case
           when exists (select 1 from payment_connections x where x.organization_id = o.id
                         and x.status = 'connected' and not x.test_mode) then 'live'
           when exists (select 1 from payment_connections x where x.organization_id = o.id
                         and x.status = 'connected') then 'test'
           else 'none'
         end,
         exists (select 1 from whatsapp_connections x where x.organization_id = o.id and x.status = 'connected')
           or exists (select 1 from ghl_connections x where x.organization_id = o.id
                       and x.status = 'connected' and x.whatsapp),
         (select x.mode from bot_settings x where x.organization_id = o.id),
         (select count(*) from guardians x where x.organization_id = o.id and x.whatsapp_opt_in),
         (select count(*) from memberships x where x.organization_id = o.id and x.role = 'parent'
           and x.status = 'active'),
         case
           when s.standing_order_plan is not null or coalesce('manual_billing' = any(s.extras), false) then 'active'
           when s.standing_order_reported_plan is not null then 'reported'
           else 'none'
         end
  from organizations o
  left join org_subscriptions s on s.organization_id = o.id
  order by o.created_at;
end $$;
--> statement-breakpoint
revoke execute on function public.platform_school_setup() from public, anon;--> statement-breakpoint
grant execute on function public.platform_school_setup() to authenticated;
