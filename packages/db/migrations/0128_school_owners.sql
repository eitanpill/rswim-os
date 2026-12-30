-- Who opened each school (Pit 2026-12-30: a new school signed up and the console did not say who): the owner's name as
-- given on sign-up, the email, a phone when the account has one, and when the account was made, confirmed and last
-- used. Platform admins only, like platform_school_setup(). An admin inside a school on a support visit holds an owner
-- membership for the visit; that admin is not the school's owner and is left out.
create or replace function public.platform_school_owners()
returns table (
  organization_id uuid, user_id uuid, name text, email text, phone text, signed_up_at timestamptz,
  email_confirmed_at timestamptz, last_sign_in_at timestamptz, owners bigint
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  if not app.is_platform_admin() then raise exception 'common.errors.forbidden' using errcode = 'RSW01'; end if;
  return query
  with real_owners as (
    select m.organization_id, m.user_id, m.created_at
    from memberships m
    where m.role = 'owner' and m.status = 'active'
      and not exists (
        select 1 from platform_support_sessions v
        where v.organization_id = m.organization_id and v.user_id = m.user_id and v.ended_at is null
          and v.prior_role is distinct from 'owner'
      )
  ), firsts as (
    select distinct on (r.organization_id) r.organization_id, r.user_id,
           count(*) over (partition by r.organization_id) as owners
    from real_owners r
    order by r.organization_id, r.created_at, r.user_id
  )
  select f.organization_id, f.user_id,
         nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')), ''),
         u.email::text, nullif(u.phone::text, ''), u.created_at, u.email_confirmed_at, u.last_sign_in_at,
         f.owners
  from firsts f
  join auth.users u on u.id = f.user_id;
end $$;
--> statement-breakpoint
revoke execute on function public.platform_school_owners() from public, anon;--> statement-breakpoint
grant execute on function public.platform_school_owners() to authenticated;
