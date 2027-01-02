-- ─── A drawn signature on the swim school's forms ───────────────────────────
-- A family now signs a form with the signer's full name and a drawn signature (strokes of points, the same pad the
-- freediving forms use). Both columns are optional: acceptances from before, and those the office records from paper
-- or the phone, stay valid without one. The drawing is sealed under the school's forms key like the answers: the app
-- sends the plain strokes with the sealed copy, and the trigger keeps only the sealed one.
ALTER TABLE "form_submissions" ADD COLUMN "signer_name" text;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD COLUMN "signature" jsonb;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD COLUMN "enc_signature" "bytea";--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_signer_name_check"
  CHECK (signer_name is null or char_length(btrim(signer_name)) between 2 and 120);--> statement-breakpoint

create or replace function app.form_submission_seal() returns trigger
language plpgsql as $$
begin
  if new.enc_answers is not null then new.answers := '{}'::jsonb; end if;
  if new.enc_signature is not null then new.signature := null; end if;
  return new;
end $$;
--> statement-breakpoint

-- Append-only, except that the background job may seal a row written before sealing existed (its answers, and its
-- drawing when it has one).
create or replace function app.guard_form_submission() returns trigger
language plpgsql as $$
declare keep form_submissions;
begin
  if tg_op = 'UPDATE' and current_user = 'rswim_system'
     and ((old.enc_answers is null and new.enc_answers is not null)
          or (old.signature is not null and old.enc_signature is null and new.enc_signature is not null)) then
    keep := old;
    if new.enc_answers is not null then
      keep.enc_answers := new.enc_answers;
      keep.answers := '{}'::jsonb;
    end if;
    if old.signature is not null and new.enc_signature is not null then
      keep.enc_signature := new.enc_signature;
      keep.signature := null;
    end if;
    return keep;
  end if;
  if tg_op = 'DELETE' and app.org_deleted(old.organization_id) then
    return old;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
end $$;
