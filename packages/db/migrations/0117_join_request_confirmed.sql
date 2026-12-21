-- The office takes a join request: the person joins a family the school already has only when that family's phone or
-- email is the person's own confirmed sign-in phone or email (as with "we found you"); otherwise a new family is opened
-- with the children the parent named.
create or replace function public.accept_join_request(p_id uuid) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  req join_requests := app.open_join_request(p_id);
  g guardians;
  hh uuid;
  kid jsonb;
  v_phone text;
  v_email text;
begin
  if exists (select 1 from memberships m where m.organization_id = req.organization_id and m.user_id = req.user_id) then
    raise exception 'join.errors.alreadyMember' using errcode = 'RSW01';
  end if;
  -- The requester's own confirmed sign-in phone and email (the phone in the request is only what they typed).
  select case when nullif(u.phone, '') is not null and u.phone_confirmed_at is not null
              then '+' || ltrim(u.phone, '+') end,
         case when nullif(trim(u.email), '') is not null and u.email_confirmed_at is not null
              then lower(trim(u.email)) end
    into v_phone, v_email
  from auth.users u where u.id = req.user_id;
  select * into g from guardians x
  where x.organization_id = req.organization_id
    and ((v_phone is not null and x.phone_e164 = v_phone)
         or (v_email is not null and lower(trim(x.email)) = v_email))
    and not exists (select 1 from memberships m where m.organization_id = x.organization_id and m.guardian_id = x.id)
  order by (x.phone_e164 is not distinct from v_phone) desc, x.created_at limit 1;
  if g.id is null then
    insert into households (organization_id, display_name)
      values (req.organization_id, req.first_name || ' ' || req.last_name) returning id into hh;
    insert into guardians (organization_id, household_id, first_name, last_name, phone_e164, email, is_billing_contact)
      -- A typed phone another family of the school already has stays off the new family: the bot and the
      -- messages go by phone, and they must not reach that family's phone or answer it with this one's data.
      values (req.organization_id, hh, req.first_name, req.last_name,
              case when req.phone_e164 = v_phone
                     or not exists (select 1 from guardians o where o.organization_id = req.organization_id
                                    and o.phone_e164 = req.phone_e164)
                   then req.phone_e164 else v_phone end,
              req.email, true)
      returning * into g;
  end if;
  for kid in select * from jsonb_array_elements(req.children) loop
    if not exists (select 1 from students s where s.organization_id = req.organization_id
                   and s.household_id = g.household_id and s.first_name = kid ->> 'firstName') then
      insert into students (organization_id, household_id, first_name, last_name, dob)
        values (req.organization_id, g.household_id, kid ->> 'firstName', req.last_name,
                nullif(kid ->> 'dob', '')::date);
    end if;
  end loop;
  insert into memberships (organization_id, user_id, role, guardian_id)
    values (req.organization_id, req.user_id, 'parent', g.id);
  update join_requests set status = 'accepted', guardian_id = g.id, handled_by = app.current_user_id(),
         handled_at = now()
  where id = req.id;
  -- Someone with no other school opens the app straight into this one.
  if not exists (select 1 from memberships m where m.user_id = req.user_id and m.organization_id <> req.organization_id
                 and m.status = 'active') then
    update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
      || jsonb_build_object('active_org_id', req.organization_id)
    where id = req.user_id;
  end if;
  insert into outbox (organization_id, event_type, payload, idempotency_key)
    values (req.organization_id, 'school.join_accepted',
            jsonb_build_object('requestId', req.id, 'guardianId', g.id, 'userId', req.user_id),
            format('school.join_accepted:%s', req.id));
  return g.id;
end $$;
--> statement-breakpoint
revoke execute on function public.accept_join_request(uuid) from public, anon;
--> statement-breakpoint
grant execute on function public.accept_join_request(uuid) to authenticated;
