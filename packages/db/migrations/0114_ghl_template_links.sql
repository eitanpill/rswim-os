-- WhatsApp templates through GHL (2026-12-18): the worker finds each message's template in the sub-account by its fixed
-- name and keeps what it found, so our setup sees which templates a school still lacks.
alter table ghl_connections add column template_links jsonb;--> statement-breakpoint
grant select (template_links) on ghl_connections to authenticated;
