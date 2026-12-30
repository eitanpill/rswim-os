-- Whoever opens a school leaves a way to reach them (Pit 2026-12-30): sign-up asks the owner's full name and phone and
-- keeps them on the account (user metadata `full_name`, `contact_phone`); an account made before that, or one that
-- reaches the opening of a school another way, gives its phone there and it is kept here. The platform's own table,
-- like sales_call_requests: one row per account, written only through public.set_my_contact_phone, read by the
-- account itself and, beside each school, by platform admins through public.platform_school_owners().
CREATE TABLE "owner_contacts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "owner_contacts_phone_check" CHECK ("owner_contacts"."phone" ~ '^\+[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
ALTER TABLE "owner_contacts"
  ADD CONSTRAINT "owner_contacts_user_fk" FOREIGN KEY ("user_id") REFERENCES auth.users (id) ON DELETE cascade;--> statement-breakpoint
alter table owner_contacts enable row level security;--> statement-breakpoint
revoke all on owner_contacts from anon, authenticated, rswim_system;--> statement-breakpoint
grant select on owner_contacts to authenticated;--> statement-breakpoint
create policy owner_contacts_self on owner_contacts for select to authenticated
  using (user_id = auth.uid());--> statement-breakpoint
-- The caller's phone for reaching them: the account's own (a phone sign-in), the one given on sign-up, else the one
-- given when opening a school.
create or replace function public.my_contact_phone()
returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    nullif(u.phone::text, ''),
    nullif(btrim(u.raw_user_meta_data ->> 'contact_phone'), ''),
    (select c.phone from owner_contacts c where c.user_id = u.id)
  )
  from auth.users u where u.id = auth.uid()
$$;
--> statement-breakpoint
revoke all on function public.my_contact_phone() from public, anon;--> statement-breakpoint
grant execute on function public.my_contact_phone() to authenticated;--> statement-breakpoint
create or replace function public.set_my_contact_phone(p_phone text)
returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'common.errors.forbidden' using errcode = 'RSW01'; end if;
  insert into owner_contacts (user_id, phone) values (auth.uid(), btrim(p_phone))
  on conflict (user_id) do update set phone = excluded.phone, updated_at = now();
end $$;
--> statement-breakpoint
revoke all on function public.set_my_contact_phone(text) from public, anon;--> statement-breakpoint
grant execute on function public.set_my_contact_phone(text) to authenticated;--> statement-breakpoint
-- The console's owner line now finds the phone given on sign-up or on opening the school too.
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
         u.email::text,
         coalesce(
           nullif(u.phone::text, ''),
           nullif(btrim(u.raw_user_meta_data ->> 'contact_phone'), ''),
           (select c.phone from owner_contacts c where c.user_id = u.id)
         ),
         u.created_at, u.email_confirmed_at, u.last_sign_in_at,
         f.owners
  from firsts f
  join auth.users u on u.id = f.user_id;
end $$;
