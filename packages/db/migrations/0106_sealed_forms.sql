ALTER TABLE "org_keys" ADD COLUMN "wrapped_forms_key" "bytea";--> statement-breakpoint
ALTER TABLE "form_submissions" ADD COLUMN "enc_answers" "bytea";--> statement-breakpoint
ALTER TABLE "dive_form_signatures" ADD COLUMN "enc_answers" "bytea";--> statement-breakpoint
ALTER TABLE "dive_form_signatures" ADD COLUMN "enc_signature" "bytea";--> statement-breakpoint
ALTER TABLE "dive_form_signatures" ADD COLUMN "enc_policy_number" "bytea";--> statement-breakpoint

-- ─── Signed forms are stored sealed ─────────────────────────────────────────
-- Health answers, drawn signatures and insurance policy numbers are encrypted by the app under a per-school forms key
-- (org_keys.wrapped_forms_key, wrapped by RSWIM_MASTER_KEY). Unlike the main data key it is handed to any member's
-- session, because families and divers sign their own forms and read them back; row security still decides which
-- rows each person sees. The app sends the plain values with the sealed ones so the database can still check the
-- form; the triggers below keep only the sealed copy.

create or replace function app.forms_key() returns bytea
language sql stable security definer set search_path = public, pg_temp as $$
  select k.wrapped_forms_key from org_keys k where k.organization_id = app.definer_org()
$$;
--> statement-breakpoint

-- The first caller stores the school's forms key; later callers get the one already stored.
create or replace function app.set_forms_key(p_wrapped bytea) returns bytea
language sql volatile security definer set search_path = public, pg_temp as $$
  update org_keys set wrapped_forms_key = coalesce(wrapped_forms_key, p_wrapped)
  where organization_id = app.definer_org()
  returning wrapped_forms_key
$$;
--> statement-breakpoint

create or replace function app.form_submission_seal() returns trigger
language plpgsql as $$
begin
  if new.enc_answers is not null then new.answers := '{}'::jsonb; end if;
  return new;
end $$;
--> statement-breakpoint
create trigger form_submission_seal before insert on form_submissions
  for each row execute function app.form_submission_seal();
--> statement-breakpoint

-- Append-only, except that the background job may seal a row written before sealing existed.
create or replace function app.guard_form_submission() returns trigger
language plpgsql as $$
declare keep form_submissions;
begin
  if tg_op = 'UPDATE' and current_user = 'rswim_system'
     and old.enc_answers is null and new.enc_answers is not null then
    keep := old;
    keep.enc_answers := new.enc_answers;
    keep.answers := '{}'::jsonb;
    return keep;
  end if;
  if tg_op = 'DELETE' and app.org_deleted(old.organization_id) then
    return old;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
end $$;
--> statement-breakpoint
drop trigger form_submissions_append_only on form_submissions;
--> statement-breakpoint
create trigger form_submissions_append_only before update or delete on form_submissions
  for each row execute function app.guard_form_submission();
--> statement-breakpoint

-- Runs after dive_form_signature_fill (triggers fire by name), so the plain values were checked first.
create or replace function app.dive_form_signature_seal() returns trigger
language plpgsql as $$
begin
  if new.enc_answers is not null then new.answers := '{}'::jsonb; end if;
  if new.enc_signature is not null then new.signature := '[]'::jsonb; end if;
  if new.policy_number is null then
    new.enc_policy_number := null;
  elsif new.enc_policy_number is not null then
    new.policy_number := right(btrim(new.policy_number), 4);
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger dive_form_signature_seal before insert on dive_form_signatures
  for each row execute function app.dive_form_signature_seal();
--> statement-breakpoint

create or replace function app.guard_dive_form_signature() returns trigger
language plpgsql as $$
declare keep dive_form_signatures;
begin
  if tg_op = 'DELETE' then
    if app.org_deleted(old.organization_id) then return old; end if;
    raise exception 'dive_form_signatures is append-only' using errcode = 'insufficient_privilege';
  end if;
  -- The background job seals a row written before sealing existed; nothing else changes.
  if current_user = 'rswim_system' and old.enc_answers is null and new.enc_answers is not null then
    keep := old;
    keep.enc_answers := new.enc_answers;
    keep.answers := '{}'::jsonb;
    if new.enc_signature is not null then
      keep.enc_signature := new.enc_signature;
      keep.signature := '[]'::jsonb;
    end if;
    if old.policy_number is not null and new.enc_policy_number is not null then
      keep.enc_policy_number := new.enc_policy_number;
      keep.policy_number := right(btrim(old.policy_number), 4);
    end if;
    return keep;
  end if;
  if not app.is_owner_or_admin() then
    raise exception 'common.errors.forbidden' using errcode = 'RSW01';
  end if;
  if old.review <> 'pending' or new.review not in ('cleared', 'refused') then
    raise exception 'dive.errors.reviewNotPending' using errcode = 'RSW01';
  end if;
  keep := old;
  keep.review := new.review;
  keep.review_note := nullif(btrim(coalesce(new.review_note, '')), '');
  keep.file_id := coalesce(new.file_id, old.file_id);
  keep.reviewed_by := app.current_user_id();
  keep.reviewed_at := now();
  return keep;
end $$;
--> statement-breakpoint

-- Sealing an old row must not move the diver's dates (an old insurance row would set an earlier end).
create or replace function app.dive_form_apply() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.review is not distinct from old.review then
    return new;
  end if;
  if new.kind = 'waiver' then
    update dive_divers set waiver_signed_on = (
      select max((s.signed_at at time zone 'Asia/Jerusalem')::date) from dive_form_signatures s
      where s.diver_id = new.diver_id and s.kind = 'waiver')
    where id = new.diver_id;
  elsif new.kind = 'health' and new.review in ('none', 'cleared') then
    update dive_divers set medical_expires_on = greatest(medical_expires_on, new.valid_until)
    where id = new.diver_id;
  elsif new.kind = 'insurance' then
    update dive_divers set insurance_expires_on = new.valid_until where id = new.diver_id;
  end if;
  return new;
end $$;
