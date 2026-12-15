-- One-button WhatsApp (Meta's Embedded Signup): a number can now be connected by the platform's Meta app instead of
-- what the owner copied from WhatsApp Manager. `source` says which; a signed-up number that stays on the WhatsApp
-- Business phone app too (coexistence) is never registered again; a number the platform registers keeps its
-- two-step PIN sealed with the org's data key; `onboarded_at` is when the worker finished setting it up.
alter table whatsapp_connections
  add column source text not null default 'manual',
  add column coexistence boolean not null default false,
  add column enc_pin bytea,
  add column onboarded_at timestamptz;
--> statement-breakpoint
alter table whatsapp_connections
  add constraint whatsapp_connections_source_check check (source in ('manual', 'signup'));
--> statement-breakpoint
-- The page reads how the number was connected and whether its setup finished; never the sealed PIN.
grant select (source, coexistence, onboarded_at) on whatsapp_connections to authenticated;
