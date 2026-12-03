-- Fix plan, item 17. The two helper tokens a business pastes into Meta and GHL (whatsapp_connections.verify_token,
-- ghl_connections.hook_token) are no longer readable column by column: the office could read them through its
-- read policy. Only the owner (and the system role) gets them, through the two functions below. The change history
-- already writes "[hidden]" for them (0099).
revoke select (verify_token) on whatsapp_connections from authenticated;--> statement-breakpoint
revoke select (hook_token) on ghl_connections from authenticated;--> statement-breakpoint
-- The owner of the school the caller is in (inside a definer function app.is_owner() looks at the owner instead).
create or replace function app.caller_is_owner() returns boolean
language sql stable set search_path = public, pg_temp as $$
  select case
    when current_setting('role', true) = 'rswim_system' then true
    else coalesce((app.current_membership()).role = 'owner', false)
  end
$$;
--> statement-breakpoint
create or replace function app.whatsapp_verify_token() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select w.verify_token from whatsapp_connections w
  where w.organization_id = app.caller_org() and app.caller_is_owner()
$$;
--> statement-breakpoint
create or replace function app.ghl_hook_token() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select g.hook_token from ghl_connections g
  where g.organization_id = app.caller_org() and app.caller_is_owner()
$$;
--> statement-breakpoint
revoke all on function app.caller_is_owner(), app.whatsapp_verify_token(), app.ghl_hook_token() from public;--> statement-breakpoint
grant execute on function app.caller_is_owner(), app.whatsapp_verify_token(), app.ghl_hook_token()
  to authenticated, rswim_system;
