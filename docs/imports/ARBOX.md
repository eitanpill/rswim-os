# Importing from Arbox

A business that runs on Arbox connects its Arbox key once, and the smart import reads its clients, team, places and
plans directly instead of a file. Plan and stages: the master document's tab "ייבוא ממערכות אחרות בלחיצה".

## Arbox's API (public v3)

- Base `https://arboxserver.arboxapp.com/api/public`, header `api-key`. The key is per business: in Arbox,
  Settings → Business settings → Integrations (open to every Arbox customer, arbox.co.il/features-pages/api).
  The specification is embedded in https://arboxserver.arboxapp.com/docs/api.
- Lists take `page` (from 1) and `limit` (at most 500) and answer `{ statusCode, data: [...] }`, with no total.
  No rate limit is published; a 429 is retried once after its `Retry-After` (at most 5 seconds).
- The same key can write. Our adapter (`packages/integrations/src/arbox.ts`) sends only GET requests to the paths in
  `ARBOX_READS` (and `/v3/reports/<name>`), and refuses anything else before it leaves.

## In the app

- Table `import_connections` (migration 0119): one row per business and system, the key sealed with the
  organization's data key (`enc_key`, out of every signed-in role's column grants), its last four characters, the
  last check's counts (`summary`) and failure (`check_error`). The owner writes it; the owner and managers read it.
- Only the owner opens the key, through `app.import_connection_key(provider)`, inside her own request. Nothing runs in
  the worker, and there is no schedule.
- Connecting surveys the business (`surveyArbox`: places, active clients, team, active plans, leads, at most 6,000
  of each). A key Arbox refuses (401/403) is never saved; one Arbox did not answer for is saved as `failed` so the
  owner can check again. Disconnecting deletes the row and the key; what was imported stays.
- The card sits on `/admin/import` and `/dive/import` (`components/import-connect.tsx`, services in
  `@rswim/domain-imports` `connections.ts`).

## Environment

- `RSWIM_ARBOX_FAKE=1` (and demo mode): a made-up Arbox (`FakeArbox`); a key containing "bad" is refused.
- `RSWIM_ARBOX_LIVE=1`: offers the real Arbox to owners. Without it (and without the fake) the card is not shown:
  the adapter has not been tried against a live account yet (stage 0).

## Status

- Stage 1 (connect, check, disconnect): built.
- Stage 0 (a live read-only look at a made-up Arbox account): waits for the account's key.
- Stage 2 (people, groups and plans into the smart import), stage 3 (leads, reading again), stage 4 (the
  "which system did you use?" guide for systems without an API, such as Boostapp): after stage 0.
