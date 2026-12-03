-- Privileges in public: the same everywhere, exactly what the migrations grant. Hosts that add their own default
-- privileges for new objects (Supabase does) end with the same set as plain Postgres.
alter default privileges in schema public revoke all on tables from anon, authenticated;--> statement-breakpoint
alter default privileges in schema public revoke all on sequences from anon, authenticated;--> statement-breakpoint
alter default privileges in schema public revoke all on functions from anon, authenticated;--> statement-breakpoint
revoke all on all tables in schema public from anon;--> statement-breakpoint
revoke truncate, references, trigger on all tables in schema public from authenticated;--> statement-breakpoint
revoke all on all sequences in schema public from anon, authenticated;--> statement-breakpoint
grant usage on sequence audit_log_id_seq to authenticated;--> statement-breakpoint
-- Revoking a table-level privilege takes its column privileges with it, so each column list is granted again.
revoke delete on ai_usage from authenticated;--> statement-breakpoint
revoke update on ai_usage from authenticated;--> statement-breakpoint
revoke insert on audit_log from authenticated;--> statement-breakpoint
revoke delete on coach_weeks from authenticated;--> statement-breakpoint
revoke delete on dead_letters from authenticated;--> statement-breakpoint
revoke insert on dead_letters from authenticated;--> statement-breakpoint
revoke select on dead_letters from authenticated;--> statement-breakpoint
revoke update on dead_letters from authenticated;--> statement-breakpoint
revoke delete on directory_memberships from authenticated;--> statement-breakpoint
revoke insert on directory_memberships from authenticated;--> statement-breakpoint
revoke select on directory_memberships from authenticated;--> statement-breakpoint
revoke update on directory_memberships from authenticated;--> statement-breakpoint
revoke select on ghl_connections from authenticated;--> statement-breakpoint
grant select (check_error, checked_at, connected_at, connected_by, created_at, foreign_replies, id, last_error, last_foreign_at, last_inbound_at, location_id, location_name, mode, organization_id, status, summary, updated_at, whatsapp, write_back) on ghl_connections to authenticated;--> statement-breakpoint
revoke select on household_billing from authenticated;--> statement-breakpoint
grant select (created_at, household_id, id, notes, organization_id, payer_email, payer_id_last4, payer_name, preferred_method, reimbursement_profile_id, updated_at) on household_billing to authenticated;--> statement-breakpoint
revoke insert on inbound_messages from authenticated;--> statement-breakpoint
revoke delete on inbox_receipts from authenticated;--> statement-breakpoint
revoke insert on inbox_receipts from authenticated;--> statement-breakpoint
revoke select on inbox_receipts from authenticated;--> statement-breakpoint
revoke update on inbox_receipts from authenticated;--> statement-breakpoint
revoke select on invoicing_connections from authenticated;--> statement-breakpoint
grant select (connected_by, created_at, credential_hints, id, last_check_error, last_checked_at, organization_id, provider, status, updated_at) on invoicing_connections to authenticated;--> statement-breakpoint
revoke delete on join_requests from authenticated;--> statement-breakpoint
revoke insert on join_requests from authenticated;--> statement-breakpoint
revoke update on join_requests from authenticated;--> statement-breakpoint
revoke delete on lodging_payments from authenticated;--> statement-breakpoint
revoke update on lodging_payments from authenticated;--> statement-breakpoint
revoke delete on org_keys from authenticated;--> statement-breakpoint
revoke insert on org_keys from authenticated;--> statement-breakpoint
revoke select on org_keys from authenticated;--> statement-breakpoint
revoke update on org_keys from authenticated;--> statement-breakpoint
revoke select on org_settings from authenticated;--> statement-breakpoint
grant select (billing_run_day, branding, integrations, organization_id, quiet_hours, updated_at, vat_rate_bp) on org_settings to authenticated;--> statement-breakpoint
revoke insert on outbox from authenticated;--> statement-breakpoint
revoke select on payment_connections from authenticated;--> statement-breakpoint
grant select (connected_by, created_at, credential_hints, id, last_check_error, last_checked_at, methods, organization_id, provider, status, updated_at) on payment_connections to authenticated;--> statement-breakpoint
revoke delete on platform_admins from authenticated;--> statement-breakpoint
revoke insert on platform_admins from authenticated;--> statement-breakpoint
revoke update on platform_admins from authenticated;--> statement-breakpoint
revoke delete on platform_card_setups from authenticated;--> statement-breakpoint
revoke update on platform_card_setups from authenticated;--> statement-breakpoint
grant update (external_id) on platform_card_setups to authenticated;--> statement-breakpoint
revoke delete on platform_settings from authenticated;--> statement-breakpoint
revoke insert on platform_settings from authenticated;--> statement-breakpoint
revoke select on platform_settings from authenticated;--> statement-breakpoint
revoke update on platform_settings from authenticated;--> statement-breakpoint
revoke delete on platform_support_sessions from authenticated;--> statement-breakpoint
revoke insert on platform_support_sessions from authenticated;--> statement-breakpoint
revoke select on platform_support_sessions from authenticated;--> statement-breakpoint
revoke update on platform_support_sessions from authenticated;--> statement-breakpoint
revoke insert on push_devices from authenticated;--> statement-breakpoint
revoke update on push_devices from authenticated;--> statement-breakpoint
revoke delete on request_limits from authenticated;--> statement-breakpoint
revoke insert on request_limits from authenticated;--> statement-breakpoint
revoke select on request_limits from authenticated;--> statement-breakpoint
revoke update on request_limits from authenticated;--> statement-breakpoint
revoke select on staff_invites from authenticated;--> statement-breakpoint
grant select (accepted_at, accepted_by, created_at, created_by, email, expires_at, id, organization_id, phone_e164, revoked_at, role, staff_member_id) on staff_invites to authenticated;--> statement-breakpoint
revoke select on staff_members from authenticated;--> statement-breakpoint
grant select (created_at, email, employment_type, end_date, first_name, gender, id, last_name, notes, organization_id, phone_e164, skills, start_date, status, updated_at) on staff_members to authenticated;--> statement-breakpoint
revoke select on students from authenticated;--> statement-breakpoint
grant select (created_at, custody_pattern, dob, first_name, gender, grade, has_medical_notes, household_id, id, is_self_guardian, last_name, level_id, organization_id, photo_consent, preferred_staff_id, requires_female_instructor, school, updated_at, water_fear) on students to authenticated;--> statement-breakpoint
revoke delete on tenant_databases from authenticated;--> statement-breakpoint
revoke insert on tenant_databases from authenticated;--> statement-breakpoint
revoke select on tenant_databases from authenticated;--> statement-breakpoint
revoke update on tenant_databases from authenticated;--> statement-breakpoint
revoke delete on webhook_events from authenticated;--> statement-breakpoint
revoke insert on webhook_events from authenticated;--> statement-breakpoint
revoke select on webhook_events from authenticated;--> statement-breakpoint
revoke update on webhook_events from authenticated;--> statement-breakpoint
revoke select on whatsapp_connections from authenticated;--> statement-breakpoint
grant select (business_account_id, check_error, checked_at, connected_by, created_at, display_phone, id, last_error, last_inbound_at, organization_id, phone_number_id, quality, status, subscribed_at, updated_at, verified_name) on whatsapp_connections to authenticated;--> statement-breakpoint
-- Functions: as the migrations granted them.
do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace
      and proname in ('branding_for_host', 'dive_club_public', 'public_plans', 'school_directory', 'school_public') loop
    execute format('grant execute on function %s to anon', f);
  end loop;
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace
      and proname in ('accept_join_request', 'accept_staff_invite', 'branding_for_host', 'claim_by_phone', 'create_school', 'decline_join_request', 'delete_my_account', 'dive_club_public', 'dive_join_club', 'my_branding', 'my_join_requests', 'my_memberships', 'my_phone_matches', 'my_school_database', 'my_schools', 'my_sole_owned_schools', 'owner_billing_details', 'owner_change_plan', 'owner_subscription_action', 'platform_database_settings', 'platform_network', 'platform_request_billing', 'platform_retry_school_database', 'platform_school_databases', 'platform_schools', 'platform_set_new_school_database', 'portal_book_slot', 'portal_cancel_slot_booking', 'portal_my_slot_bookings', 'portal_open_slots', 'public_plans', 'register_push_device', 'request_to_join', 'school_directory', 'school_public', 'switch_school') loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
