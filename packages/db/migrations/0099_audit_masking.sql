-- Fix plan, stage 8: the change history keeps that a sensitive field changed, never its value. Sealed columns
-- (enc_*) were already masked; webhook tokens, health answers, drawn signatures and policy numbers join them.
create or replace function app.audit_hidden(k text) returns boolean
language sql immutable as $$
  select k like 'enc\_%' or k like '%\_token' or k in ('answers', 'signature', 'policy_number')
$$;
--> statement-breakpoint

create or replace function app.audit_row() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  old_j jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else '{}'::jsonb end;
  new_j jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else '{}'::jsonb end;
  diff jsonb := '{}'::jsonb;
  k text;
  row_j jsonb := case when tg_op = 'DELETE' then old_j else new_j end;
begin
  for k in select jsonb_object_keys(old_j || new_j) loop
    continue when k in ('updated_at', 'created_at');
    continue when (old_j -> k) is not distinct from (new_j -> k);
    diff := diff || jsonb_build_object(k, case
      when k like 'enc\_%' then '"[encrypted]"'::jsonb
      when app.audit_hidden(k) then '"[hidden]"'::jsonb
      when tg_op = 'UPDATE' then jsonb_build_object('old', old_j -> k, 'new', new_j -> k)
      else coalesce(new_j -> k, old_j -> k)
    end);
  end loop;
  if tg_op = 'UPDATE' and diff = '{}'::jsonb then
    return null;
  end if;
  insert into audit_log (organization_id, actor_id, action, subject_type, subject_id, diff)
  values (
    coalesce((row_j ->> 'organization_id')::uuid, (row_j ->> 'id')::uuid),
    app.current_user_id(),
    lower(tg_op),
    tg_table_name,
    coalesce(row_j ->> 'id', row_j ->> 'key'),
    diff
  );
  return null;
end $$;
--> statement-breakpoint

-- Entries written before this change lose the values too (the log stays append-only for everyone else).
alter table audit_log disable trigger audit_log_append_only;
--> statement-breakpoint
update audit_log a
set diff = (
  select jsonb_object_agg(e.key, case when app.audit_hidden(e.key) and e.key not like 'enc\_%'
                                      then '"[hidden]"'::jsonb else e.value end)
  from jsonb_each(a.diff) e
)
where jsonb_typeof(a.diff) = 'object'
  and exists (select 1 from jsonb_object_keys(a.diff) k where app.audit_hidden(k) and k not like 'enc\_%');
--> statement-breakpoint
alter table audit_log enable trigger audit_log_append_only;
