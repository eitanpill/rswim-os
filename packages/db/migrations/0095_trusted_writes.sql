-- Fix plan, stage 5. Signed-in users write the event queue and the audit log only through the app's own functions,
-- and a school's identity columns are changed only by the platform's own plumbing.
--
-- app.emit_event / app.write_audit: the same rules the insert policies had (own school, own name), run as the
-- function's owner. The `app` schema is not served over HTTP, so only the app's own connection reaches them.
-- The role the caller set for this transaction (inside a definer function current_user is the owner).
create or replace function app.caller_is_limited() returns boolean
language sql stable set search_path = pg_catalog as $$
  select coalesce(current_setting('role', true), 'none') in ('authenticated', 'rswim_system')
$$;
--> statement-breakpoint
-- app.current_org() as the caller sees it (inside a definer function app.is_system() looks at the owner instead).
create or replace function app.caller_org() returns uuid
language sql stable set search_path = public, pg_temp as $$
  select case
    when current_setting('role', true) = 'rswim_system' then nullif(current_setting('app.org_id', true), '')::uuid
    else (app.current_membership()).organization_id
  end
$$;
--> statement-breakpoint
create or replace function app.emit_event(
  p_id uuid, p_org uuid, p_type text, p_payload jsonb, p_key text
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Checked for the signed-in and system roles, exactly as the insert policy did; the owner's plumbing is trusted.
  if app.caller_is_limited() and (p_org is null or p_org is distinct from app.caller_org()) then
    raise exception 'event for another school' using errcode = 'insufficient_privilege';
  end if;
  insert into outbox (id, organization_id, event_type, payload, idempotency_key)
    values (p_id, p_org, p_type, p_payload, p_key)
    on conflict do nothing;
end $$;
--> statement-breakpoint
create or replace function app.write_audit(
  p_org uuid, p_actor uuid, p_action text, p_subject_type text, p_subject_id text, p_diff jsonb
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if app.caller_is_limited() and (p_org is null or p_org is distinct from app.caller_org()
     or p_actor is distinct from app.current_user_id()) then
    raise exception 'audit entry for another school or person' using errcode = 'insufficient_privilege';
  end if;
  insert into audit_log (organization_id, actor_id, action, subject_type, subject_id, diff)
    values (p_org, p_actor, p_action, p_subject_type, p_subject_id, p_diff);
end $$;
--> statement-breakpoint
revoke all on function app.emit_event(uuid, uuid, text, jsonb, text) from public;
revoke all on function app.write_audit(uuid, uuid, text, text, text, jsonb) from public;
grant execute on function app.caller_is_limited() to authenticated, rswim_system;
grant execute on function app.caller_org() to authenticated, rswim_system;
grant execute on function app.emit_event(uuid, uuid, text, jsonb, text) to authenticated, rswim_system;
grant execute on function app.write_audit(uuid, uuid, text, text, text, jsonb) to authenticated, rswim_system;
--> statement-breakpoint
-- No direct inserts by signed-in users any more (the worker's system role keeps its policies).
revoke insert on outbox, audit_log from authenticated;
drop policy if exists outbox_insert on outbox;
drop policy if exists audit_insert on audit_log;
create policy outbox_insert on outbox for insert to rswim_system
  with check (organization_id = (select app.current_org()));
create policy audit_insert on audit_log for insert to rswim_system
  with check (organization_id = (select app.current_org())
              and actor_id is not distinct from (select app.current_user_id()));
--> statement-breakpoint
-- A school's identity (its address, status and kind) is not something a signed-in user edits: only the platform's
-- functions and plumbing, which run as the owner, change it.
create or replace function app.guard_org_identity() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user = 'authenticated' and (
       new.id is distinct from old.id
    or new.slug is distinct from old.slug
    or new.status is distinct from old.status
    or new.vertical is distinct from old.vertical
    or new.created_at is distinct from old.created_at
  ) then
    raise exception 'these school fields are not editable here' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
--> statement-breakpoint
drop trigger if exists guard_org_identity on organizations;
create trigger guard_org_identity before update on organizations
  for each row execute function app.guard_org_identity();
