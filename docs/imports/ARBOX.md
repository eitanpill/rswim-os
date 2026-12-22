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

## The import (stage 2)

"Import from Arbox" on the card (`importFromArboxAction`) opens the key, reads the business (`readArboxBusiness`:
active clients, team, active memberships, the "קבועים" and "חוגים" reports; a report Arbox will not serve counts as
empty), turns it into sheets (`arbox-policies.ts` in `@rswim/domain-imports`) and hands them to the smart import as a
draft named "Arbox". From there the review screen, the brain's questions, groups opened from their names, saving and
the 24-hour undo are the smart import's own. The rules (written from the published API, to be checked on a real
business):

- Clients sharing a phone are one family. Under 18 by birthday (else by a course's age) is a child; the adult with no
  class of their own is the parent. Unknown age is a child when someone shares the phone, else a swimmer of their own.
- An adult with a regular class is a swimmer (a row of their own); another adult on a family's phone is named in its
  note.
- Each regular class is one row with group "<day> <hour> <place>" (Arbox's `day_of_week` read as an English or Hebrew
  name, or 0/7 = Sunday … 6 = Saturday), the class's name as the level and its coach in the note. A child with no
  regular class but a course gets the course's name as its group.
- Active memberships (name and price) fill the plan column; the debt, summed per family, goes to the first row's
  balance. A club's clients are divers.



- `RSWIM_ARBOX_FAKE=1` (and demo mode): a made-up Arbox (`FakeArbox`); a key containing "bad" is refused.
- `RSWIM_ARBOX_LIVE=1`: offers the real Arbox to owners. Without it (and without the fake) the card is not shown:
  the adapter has not been tried against a live account yet (stage 0).

## Status

- Stage 1 (connect, check, disconnect): built, in production behind `RSWIM_ARBOX_LIVE`.
- Stage 0: Arbox's free plan has no API key (Pit, 22.12). Stage 2 is built from the published API; a one-time
  read-only check on a real business that agrees (with Pit's OK) comes before `RSWIM_ARBOX_LIVE` is set.
- Stage 2 (people, groups and plans into the smart import): built. Stage 3 (leads, reading again), stage 4 (the
  "which system did you use?" guide for systems without an API, such as Boostapp): after stage 0.

## "Which system are you coming from?" (stage 4)

The import screens (`/admin/import`, `/dive/import`) open with one question (`components/import-source.tsx`):
Arbox, Boostapp, Hoogos (swim schools only), GHL, Excel, Google Sheets or something else. The answer is the address
(`?from=<system>`), so the setup screen (`/admin/onboarding`) links straight to it. Each answer shows three steps for
taking the data out of that system and a link to where it goes here: Arbox's key card where Arbox is offered
(`arboxOffered()`), otherwise its reports exported to Excel; the GHL page for GHL; the smart upload for everything that
leaves as a file. The export steps for Arbox and Boostapp are written from their public pages, not from inside their
accounts: when a menu is named differently, the step still says what to look for and to ask that system's support.
## Leads and reading again (stage 3)

- **Leads.** When the check found open leads, the Arbox card offers "bring the leads from Arbox": the web app reads
  `/v3/leads` with the sealed key and `bringArboxLeads` (`@rswim/domain-crm`, `arbox-lead-policies.ts`) puts each new
  phone on the leads board with source `arbox` (migration 0121). The stage comes from the business's own status words
  (a trial named in it is `trial_booked`, a new one `new`, any other `talking`), and the note keeps Arbox's source,
  status and branch. A phone already on file as a lead, family, staff member or diver is left alone, a personal
  contact or a lead without a phone stays out, so asking again adds nobody twice. Nothing is written to Arbox.
- **Reading again.** A read of Arbox keeps `ARBOX_LINK` as its source (`import_runs.source.link`). Once one was saved,
  the button reads Arbox again: every sheet is read afresh, the owner's corrections from the last saved read are
  carried over (`carryCorrections`), and the draft is compared with it like a Google sheet read again (`syncOf`: new
  families, new children, children moved to another group, families Arbox no longer has, shown only). The sheet's own
  "read again" card offers only real links (`lastSheetImport`).
- Not built (each needs its own decision): past customers as leads, a scheduled sync, writing back to Arbox.
