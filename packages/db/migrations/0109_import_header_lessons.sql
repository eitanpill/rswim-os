CREATE TABLE "import_header_lessons" (
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"header" text NOT NULL,
	"field" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_header_lessons_organization_id_kind_header_pk" PRIMARY KEY("organization_id","kind","header"),
	CONSTRAINT "import_header_lessons_kind_check" CHECK (kind in ('families', 'divers', 'staff', 'mandates')),
	CONSTRAINT "import_header_lessons_size_check" CHECK (char_length("import_header_lessons"."header") between 1 and 60 and char_length("import_header_lessons"."field") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "import_header_lessons" ADD CONSTRAINT "import_header_lessons_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_header_lessons_kind_header" ON "import_header_lessons" USING btree ("kind","header");--> statement-breakpoint
-- The import brain learns across schools (stage ב׳ 5b). The table holds headers and field names only, never a row,
-- and no signed-in role reads or writes it directly: a school's owner or admin teaches through
-- app.teach_import_headers (her own school's rows only) and reads through app.shared_import_headers, which answers a
-- header only once at least three schools taught it the same field, and only that field. It lives in the platform's
-- own database (the web app reaches it with withControlPlane, also for a school with its own database).
alter table import_header_lessons enable row level security;--> statement-breakpoint
create or replace function app.teach_import_headers(p_lessons jsonb) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := (app.current_membership()).organization_id;
  v_role text := (app.current_membership()).role;
  v_n integer;
begin
  if v_org is null or v_role not in ('owner', 'admin') then
    raise exception 'only a school''s owner or admin teaches the import' using errcode = '42501';
  end if;
  insert into import_header_lessons (organization_id, kind, header, field, updated_at)
  select distinct on (l.kind, l.header) v_org, l.kind, l.header, l.field, now()
  from jsonb_to_recordset(coalesce(p_lessons, '[]'::jsonb)) as l(kind text, header text, field text)
  where l.kind is not null and l.header is not null and l.field is not null
  limit 200
  on conflict (organization_id, kind, header) do update set field = excluded.field, updated_at = now();
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
--> statement-breakpoint
create or replace function app.shared_import_headers() returns table (kind text, header text, field text)
language sql stable security definer set search_path = public, pg_temp as $$
  with votes as (
    select l.kind, l.header, l.field, count(distinct l.organization_id) as schools
    from import_header_lessons l
    group by l.kind, l.header, l.field
  ), ranked as (
    select v.*, rank() over (partition by v.kind, v.header order by v.schools desc) as place,
           count(*) over (partition by v.kind, v.header, v.schools) as tied
    from votes v
  )
  select r.kind, r.header, r.field from ranked r
  where r.schools >= 3 and r.place = 1 and r.tied = 1
    and (app.current_membership()).role in ('owner', 'admin')
$$;
--> statement-breakpoint
revoke all on function app.teach_import_headers(jsonb), app.shared_import_headers() from public;--> statement-breakpoint
grant execute on function app.teach_import_headers(jsonb), app.shared_import_headers() to authenticated;
