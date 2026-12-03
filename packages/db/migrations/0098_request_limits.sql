-- Fix plan, stage 7: how often one visitor (by address) or one phone or email may ask for a sign-in code or open an
-- account, counted per time window. Keys are hashes, never the address, phone or email themselves. Only the web
-- server's own connection reads and writes it.
create table if not exists request_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);
--> statement-breakpoint
alter table request_limits enable row level security;
--> statement-breakpoint
revoke all on request_limits from anon, authenticated, rswim_system;
