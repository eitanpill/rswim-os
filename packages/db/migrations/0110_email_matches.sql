-- "We found you" by email too: while parents sign in with a code sent by email they have no phone on their account, so
-- the family the school already has is also found by the confirmed sign-in email (a phone match comes first).
create or replace function app.my_email() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select lower(trim(u.email)) from auth.users u
  where u.id = app.current_user_id() and nullif(trim(u.email), '') is not null and u.email_confirmed_at is not null
$$;
--> statement-breakpoint
-- The family contact a school has on file with the caller's phone or email, that nobody signed in holds yet, in a
-- school the caller is not part of.
create or replace function app.phone_match(p_org uuid) returns guardians
language sql stable security definer set search_path = public, pg_temp as $$
  select g.* from guardians g
  join organizations o on o.id = g.organization_id and o.status = 'active'
  where g.organization_id = p_org
    and (g.phone_e164 = app.my_phone() or lower(trim(g.email)) = app.my_email())
    and not exists (select 1 from memberships m where m.organization_id = g.organization_id
                    and (m.user_id = app.current_user_id() or m.guardian_id = g.id))
  order by (g.phone_e164 is not distinct from app.my_phone()) desc, g.created_at limit 1
$$;
--> statement-breakpoint
create or replace function public.my_phone_matches()
returns table (organization_id uuid, organization_name text, vertical text)
language sql stable security definer set search_path = public, pg_temp as $$
  select o.id, coalesce(nullif(s.branding ->> 'displayName', ''), o.name), o.vertical
  from organizations o left join org_settings s on s.organization_id = o.id
  where o.status = 'active' and (app.my_phone() is not null or app.my_email() is not null)
    and (app.phone_match(o.id)).id is not null
  order by 2
$$;
