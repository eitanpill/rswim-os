-- Fix plan, stage 7: a phone or an email only matches once it is confirmed (by its one-time code or the email link).
-- Plain Postgres (tests, the demo) gets the two columns Supabase already has; on Supabase this does nothing.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'auth' and table_name = 'users' and column_name = 'phone_confirmed_at') then
    execute 'alter table auth.users add column phone_confirmed_at timestamptz default now()';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'auth' and table_name = 'users' and column_name = 'email_confirmed_at') then
    execute 'alter table auth.users add column email_confirmed_at timestamptz default now()';
  end if;
end $$;
--> statement-breakpoint
-- The caller's sign-in phone as E.164, or null while it is not confirmed.
create or replace function app.my_phone() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select '+' || ltrim(u.phone, '+') from auth.users u
  where u.id = app.current_user_id() and nullif(u.phone, '') is not null and u.phone_confirmed_at is not null
$$;
--> statement-breakpoint
-- A staff invite is accepted only by the person it names, with that email or phone confirmed.
create or replace function public.accept_staff_invite(p_token text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := app.current_user_id();
  inv staff_invites;
  u record;
begin
  if uid is null then
    raise exception 'sign in first' using errcode = 'insufficient_privilege';
  end if;
  select * into inv from staff_invites
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;
  if not found or inv.revoked_at is not null or inv.accepted_at is not null or inv.expires_at < now() then
    raise exception 'invite is not valid' using errcode = 'invalid_parameter_value';
  end if;
  select email, phone, email_confirmed_at, phone_confirmed_at into u from auth.users where id = uid;
  if not ((inv.email is not null and lower(inv.email) = lower(u.email) and u.email_confirmed_at is not null)
          or (inv.phone_e164 is not null and inv.phone_e164 = '+' || ltrim(u.phone, '+')
              and u.phone_confirmed_at is not null)) then
    raise exception 'invite was sent to someone else' using errcode = 'insufficient_privilege';
  end if;
  insert into memberships (organization_id, user_id, role, staff_member_id)
  values (inv.organization_id, uid, inv.role, inv.staff_member_id);
  update staff_invites set accepted_at = now(), accepted_by = uid where id = inv.id;
  return inv.organization_id;
end $$;
