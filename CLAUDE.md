# R-SWIM OS — CLAUDE.md

Living guide for anyone (human or Claude) working in this repo. Keep it short and current.

## What this is
A multi-tenant, Hebrew-first (RTL) operating system for swim schools. Tenant #1 is R-SWIM (Reut's swim school, Jerusalem / Gush Etzion). The #1 design goal: **the business runs without the owner in the water or on WhatsApp all day.**

GoHighLevel (white-labeled "LeadYourWay") stays the marketing and lead engine. R-SWIM OS is the operational core: families, students, groups, venues, staff, money.

## Stack (see docs/adr/0001)
- pnpm workspaces + Turborepo
- `apps/web`: Next.js 15 (App Router), TypeScript strict, Server Actions (tRPC joins in Phase 1 when client-side queries appear). Surfaces: `/admin`, `/instructor`, `/parent`, `/transport`, `/accountant`, `/platform`
- `apps/worker`: Inngest functions (outbox relay, scheduled jobs)
- PostgreSQL on Supabase, Drizzle ORM, SQL migrations + RLS policies in repo
- Supabase Auth: email/password for staff, phone OTP for parents. People stay signed in until they sign out (`lib/supabase/session-policy.ts`: 400-day httpOnly cookies renewed on each refresh in the middleware, one-year ceiling); sign-out is this device only, a password change signs out the others
- Tailwind 4 + shadcn-style components in `packages/ui`, logical CSS properties only (`ms-`, `pe-`, `start-`, never `ml-`/`right-`; ESLint blocks them)
- `@hebcal/core` for the Hebrew calendar
- Vitest (domain, 100% branch coverage on policies), Playwright (E2E + RTL screenshots)
- pino logs now; Sentry and OpenTelemetry are wired when staging exists

## Layout
```
apps/
  web/                 Next.js app (admin, instructor PWA, parent portal)
  worker/              Inngest worker
  mobile/              Capacitor shell for the App Store and Google Play (docs/store/APP.md)
packages/
  db/                  Drizzle schema, migrations (0001_security.sql = RLS, triggers, auth hook), test harness
  seed/                Fake Hebrew demo data (two orgs, brief §10 edge cases)
  contracts/           Zod schemas + shared types (roles, claims, events, phones)
  domain/core/         outbox emit, relay + inbox guard (worker.ts), audit, envelope encryption
  domain/<module>/     schema.ts · policies.ts · services.ts · events.ts · api.ts (from Phase 1)
  calendar/            Hebrew calendar service (hebcal wrapper)
  money/               Agorot type, formatting, rounding helpers
  integrations/        MessagingProvider, PaymentProvider, InvoicingProvider, CrmProvider adapters
  ui/                  RTL design system (shadcn-based)
  config/              eslint, tsconfig, tailwind presets
docs/
  adr/  phases/  demos/  DOMAIN_GLOSSARY.md  ERD.md  POLICIES.md  DECISIONS.md  STATUS.md
```

## Commands
```
pnpm i
pnpm db:start            # supabase start (Docker); or use any Postgres 16 with RSWIM_PLAIN_POSTGRES=1
pnpm db:migrate          # drizzle migrations incl. RLS (needs DATABASE_URL)
pnpm db:seed             # fake Hebrew demo data (needs DATABASE_URL; RSWIM_MASTER_KEY to fill encrypted fields)
pnpm dev                 # web on :3000 + worker on :3030 (run `npx inngest-cli dev` for the Inngest dev server)
pnpm lint | typecheck | test | test:e2e | format:check
pnpm test:rls            # tenant & role isolation suite only
```
Tests that touch the database create a throwaway database through `TEST_DATABASE_ADMIN_URL`
(default `postgresql://rswim:rswim@localhost:5432/postgres`, a superuser). On plain Postgres the harness applies
`packages/db/sql/supabase-shim.sql` (roles + `auth.users`) first; never apply the shim to Supabase.
A test must not pass or fail by the calendar. `scripts/on-another-day.sh '<moment>' <command>` runs a test command as
if it were another day or hour (the tests, a throwaway Postgres and the browser share one shifted clock; Linux, needs
`faketime`), for example `scripts/on-another-day.sh 'saturday 10:30' pnpm test`. `.github/workflows/other-days.yml`
runs every suite that way each Tuesday (a Saturday morning, a Friday night, both midnights, the month's last day, a
day five weeks ahead) and opens an issue when one fails. With `CLOCK_LIMIT=<minutes>` a command that is still running
by then is stopped, after `scripts/waiting-on.sh` has printed what each of its processes was waiting on.

Sign-in codes go by SMS (Supabase phone auth, Twilio Verify). With `RSWIM_LOGIN_CODE=email` on the web app the same
page (`/login/phone`) sends the code by email instead (`lib/auth/login-channel.ts`; Supabase's email templates must
carry `{{ .Token }}`); a bot's personal invite then sends people through the school's join link.

Local demo login without Supabase: `RSWIM_DEV_AUTH=1 pnpm --filter @rswim/web dev`, then pick a persona on `/login`.
It is refused on Vercel production deployments. The web app also needs `DATABASE_URL` (it queries as the signed-in user).
`pnpm test:e2e` rebuilds a `rswim_e2e` database (migrations + fake seed) through `TEST_DATABASE_ADMIN_URL` first.
That data is built for one day, so a run that starts in the last ten minutes of the day in Israel first waits for the
new day (`apps/web/e2e/new-day.ts`).

GHL (LeadYourWay): every business connects its own sub-account in the app (`ghl_connections`, below); no GHL token is
read from the environment. The marketplace webhook route checks GHL's published signature key; `GHL_WEBHOOK_PUBLIC_KEY`
(GHL's retired RSA header) is read outside production only, for local runs and the E2E suite. For local demos run the
worker with `RSWIM_GHL_FAKE=1` (optionally `RSWIM_GHL_FAKE_CONTACTS=<fake contacts json>`). Never point tests at the
real account.

Receipts: the business's processor issues the receipt for each payment it takes, so the worker skips those
(`processorIssuesReceipts()`, off only with `RSWIM_INVOICING_FAKE=1`) and keeps a copy of the processor's own document
instead (`recordProcessorDocument`, `fetchProcessorDocument`; per processor in `docs/PAYMENTS.md`, "Receipts"). Payments the office records (cash, transfer) get
theirs from the business's own Morning account, optional (`docs/payments/MORNING.md`, `/admin/integrations/receipts`,
`/dive/receipts`; table `invoicing_connections`, API key sealed with the org's data key; `invoicingProvider(orgId)`); it runs only with `RSWIM_MORNING_LIVE=1`
(`MORNING_SANDBOX=1` for Morning's sandbox). The platform's own invoices (plans and assistant packs) get their tax invoice-receipt from the platform's Cardcom terminal, which issues one by itself on every charge: the charge's answer (`DocumentInfo`, `cardcomDocument`) is kept as the invoice's or pack's document and none of ours follows. Asking Cardcom for one ourselves (`CardcomInvoicing`, `Documents/CreateDocument` on the deal) runs only with `PLATFORM_CARDCOM_DOCUMENTS=1`, for a terminal that does not; else `PLATFORM_MORNING_API_KEY_ID`/`_SECRET`.
Grow (payments) and Green Invoice (receipts) run on fakes only until Pit's accounts exist: start the worker with
`RSWIM_GROW_FAKE=1 RSWIM_INVOICING_FAKE=1` (a mandate id containing "fail" is declined). The Grow webhook route needs
`GROW_WEBHOOK_SECRET`. Saving a payer's ID number needs `RSWIM_MASTER_KEY` in the web app's environment too.

Each business can connect its own processor in-app (`docs/PAYMENTS.md`, `/admin/integrations/payments`,
`/dive/payments`): keys sealed with the org's data key, customers pay on `/pay/<token>` by card, Bit or a standing order,
and the processor's callback lands on `/api/webhooks/pay/<connectionId>/<key>` (the owner sees each one, redacted, in
`payment_webhook_log`). Any processor can be connected in test mode
(`payment_connections.test_mode`): customers see nothing and only the owner's ₪1 test payment runs, settling nothing. With `RSWIM_GROW_FAKE=1`,
`RSWIM_PAYMENTS_SANDBOX=1` or demo mode every processor runs as the demo processor (`/pay/<token>/sandbox`); real
adapters are not live until tested against a processor's sandbox account. The worker builds links from `RSWIM_PUBLIC_URL`.
Cardcom (`cardcom.ts`, `docs/payments/CARDCOM.md`) is the first real adapter: a business's Cardcom runs only with
`RSWIM_CARDCOM_LIVE=1`; the platform's own terminal (`PLATFORM_CARDCOM_*`, web and worker) opens the sign-up card step
and charges subscriptions (`platformPaymentProvider()` in the worker, never a school's customers). Cardcom's webhook is
not signed: we only trust what `LowProfile/GetLpResult` answers for our own terminal. Grow (`grow-gateway.ts`,
`docs/payments/GROW.md`) is the second: live only with `RSWIM_GROW_LIVE=1`, the platform's Grow key is
`GROW_PLATFORM_API_KEY`, and its unsigned callback is trusted only through `getPaymentProcessInfo`. SUMIT (`sumit.ts`, `docs/payments/SUMIT.md`) is the
third: live only with `RSWIM_SUMIT_LIVE=1`, card and standing order on its hosted page, its unsigned IPN trusted only
through `billing/payments/get`, refunds made in SUMIT. PayPlus (`payplus.ts`, `docs/payments/PAYPLUS.md`) is the fourth:
live only with `RSWIM_PAYPLUS_LIVE=1` (`PAYPLUS_STAGING=1`), card, Bit and token standing orders, its callback signed
with the business's secret key (`hash` header). Tranzila (`tranzila.ts`, `docs/payments/TRANZILA.md`) is the fifth: live only with
`RSWIM_TRANZILA_LIVE=1`, card, Bit and token standing orders on the DirectNG page with a handshake that binds the sum,
its unsigned notify trusted only through the reports API, refunds made in Tranzila. Morning's payment form
(`morning-gateway.ts`, `docs/payments/MORNING-PAY.md`, `RSWIM_MORNING_PAY_LIVE=1`) and Invoice4U (`invoice4u.ts`,
`docs/payments/INVOICE4U.md`, `RSWIM_INVOICE4U_LIVE=1`) take card and Bit, each callback trusted only through the
business's own document or clearing log; Invoice4U also takes standing orders (a card saved on the family's customer
there, trusted through `GetCustomerById`, charged monthly with `ChargeWithToken`); iCount waits for its payment-page docs. Grow through Make (`grow-make.ts`, `docs/payments/GROW-MAKE.md`, `RSWIM_GROW_MAKE_LIVE=1`) serves a Grow business
without API codes: its own Make scenario (our template `apps/web/public/make/grow-aqua.blueprint.json`) opens a
Grow payment link per checkout (card with Apple and Google Pay, or Bit), Grow's callback comes straight to us and is
settled only once Grow, asked through the same scenario (`action` verify), reports it paid; refunds go through it too.

WhatsApp goes through the business's own connection (its number on Meta's Cloud API, or its GHL sub-account once the
owner turned that on; both below), or to an in-memory fake with `RSWIM_MESSAGING_FAKE=1` (a phone containing 0000000
fails); a business with no connection sends nothing. Inbound WhatsApp from GHL's marketplace arrives on the GHL webhook
route (`InboundMessage`). With the `comms.ai_triage` policy on, the worker re-classifies inbound messages with Claude using
`ANTHROPIC_API_KEY`; without it the rules classifier decides alone. With `comms.bot_enabled` on, the parents' bot
(`/admin/messages/bot`) answers families from their own data and the office's approved answers, with Claude
(`ANTHROPIC_API_KEY`) or a rules-based fake (`RSWIM_BOT_FAKE=1`) in the worker, records absences, books makeups and asks
for freezes at the brain's levels, and hands the rest to the inbox. The business brain (`docs/AI-BRAIN.md`, `/admin/brain`, owner only, table `agent_settings`) decides per kind of action whether the AI acts alone, waits for the owner, or is off; its journal is `copilot_actions`. Waiting actions go to the owner's WhatsApp when she sets an approvals number there ("כן N" / "לא N" decides them), an instructor's "אני חולה היום" opens substitute searches, "מה יש לי היום" and "נוכחות" get the instructor their lessons and the link, and any other message from the approvals number is answered by the owner's assistant (worker function `brain-inbound`; only that last part uses a model). Every morning at 07:00 it proposes payment links for old debts and instructor searches for uncovered lessons, and at 20:00 it sends the owner a WhatsApp summary of the day. Its memory (`/admin/brain/memory`, tables `business_snapshots` and `business_memories`, worker function `brain-memory` at 05:45) keeps each month's facts, what happened, and what the owner asked it to remember ("תזכור ש..." in the chat or from the approvals number). It learns from her decisions (stage 6): it suggests levels on `/admin/brain` (never sets them), skips families and amounts she dropped with a reason ("לא 12 מקרה מיוחד"), and tells her WhatsApp what it learned on Sundays at 09:00 (worker function `brain-learning`). On Sundays at 08:00 the weekly coach (stage 8, `brain-weekly-coach`, `coach.ts`, rules only) sends her the week: what went well, how last week's advice went (kept in `coach_weeks`), three priorities each with one reply that carries it out ("כן 12 13" decides several actions at once), and the next holiday against last year; on the 1st at 08:30 the monthly report (`brain-monthly-report`, `monthly.ts`) sends her the month that ended against the month before and last year; `/admin/brain/coach` shows both. It looks ahead (stage 7, `forecast-policies.ts`, policy `forecast`, rules only): the next three months as ranges with warnings and the holidays, summer and school year 2-6 weeks away against last year, on her home, `/admin/brain/forecast`, the coach, the evening summary (6, 4 and 2 weeks before) and the assistant's `forecast` tool. The owner copilot (`/admin/copilot`, policy `copilot.enabled`) runs on Claude when the web app has `ANTHROPIC_API_KEY`,
or on a rules-based fake with `RSWIM_COPILOT_FAKE=1` (demos and E2E). The owner's insights feed (command center, policy
`insights.*`) is rule-based and advisory only; the worker refreshes it daily and, with `ANTHROPIC_API_KEY`, has Claude
write each insight's explanation and next step. Trial pipeline moves need
`integrations.ghl.pipeline` (pipeline id + stage ids) in the org settings.

Store launch (`docs/store/PLAN.md`): one app for everyone. A signed-in user with no school lands on `/start` (a
school's link, the phone the office knows, or opening a school); someone in several schools switches on `/me/schools`
(`public.switch_school`, dev persona **אסף (מדריך והורה)**). Families find a school on `/schools` (search, open
signed out) or its link `/join/<slug>`; a swim school's office decides join and trial requests on `/admin/join` (link,
printable QR, search listing), and `/start` offers the school that already has the person's phone (dev personas
**דנה (הורה מחפשת בית ספר)** and **מיכל (הורה שבית הספר מכיר)**). The store app (`apps/mobile`, `docs/store/APP.md`) is a Capacitor shell that loads the site; it
sends user agent `AquaSwimApp` (`lib/native-app.ts`), links open it through `/.well-known` files built from
`RSWIM_IOS_APP_IDS` and `RSWIM_ANDROID_CERT_SHA256`, and `.github/workflows/mobile.yml` builds both platforms. Push (stage 6): the app
registers its token on `/api/push` (`push_devices`), and the dispatcher sends a family's message there first and by
WhatsApp only when no phone took it (`pushProvider()` in the worker: FCM, APNs, or `RSWIM_PUSH_FAKE=1`).
The app never shows or sells the platform's subscription (stage 8, `hiddenInApp`: sign-up, onboarding, billing and plan
screens are sent home, and their links and the trial banner are hidden).
Anyone deletes their own account on `/me/account`
(`public.delete_my_account`, each school's database first; the only owner of a school is refused; hidden dev persona
`leaver` for the E2E suite).

SaaS (Phase 10, product name `PRODUCT` in `@rswim/contracts`): visitors see the landing page with prices at `/`, whose main button books a 15-minute call with the team on `/call`
(name and phone kept first through `public.request_sales_call`, listed on `/platform`; then GHL's booking widget for
the team's calendar, `lib/sales-call.ts`), and create an owner account on `/signup` (Supabase email confirmation through `/auth/confirm`; without Supabase a real
`auth.users` row and a `signup.<userId>` dev cookie). The owner's way from `/start` leads to `/onboarding` to open a
swim school or a freediving club; platform admins (`platform_admins`)
use `/platform`. Dev personas **בית ספר חדש** and **מנהל/ת פלטפורמה** cover both. The worker verifies custom domains
by DNS TXT, or with `RSWIM_DNS_FAKE=1` accepts any `*.localhost`; it bills schools through the payment provider
(`RSWIM_GROW_FAKE=1`). Sign-up ends on `/billing/card`, where the owner saves the subscription's card (in sandbox mode
on `/billing/card/<setup>/sandbox`; the callback is `/api/webhooks/platform-card`); she changes plan, cancels and
renews on `/admin/plan` (`/dive/plan`). While the platform has no processor of its own, a platform admin turns on "pays by hand"
(`manual_billing` in `org_subscriptions.extras`) on `/platform`: the school's invoice is issued but never charged or
declined (so it is never suspended for want of a card), and the admin marks the month paid there (`markPaid`). Each paid platform invoice gets a document from the platform's own invoicing
(`platformInvoicing()` in the worker, fake with `RSWIM_INVOICING_FAKE=1`). A new business gets its starter kit on opening
(`provisionSchool`, content in `@rswim/contracts` `starter-kits.ts`); a freediving club sets up sites, programs,
sessions and its team on `/dive/setup`. `RSWIM_PLATFORM_HOSTS` (comma-separated) lists the platform's own hosts, which schools can't claim.
Plan limits are a database trigger; plan features gate screens through `requireFeature`.
Importing from the previous system (SaaS stage 5, `@rswim/domain-imports`): `/admin/import` and `/dive/import` read
Excel, CSV or a shared Google sheet, place columns by header rules (and Claude with `ANTHROPIC_API_KEY`, digits
masked), preview every row's problem, save in one transaction, undo within 24h, and send imported families a link to
sign a new standing order.
The smart import (`smart.ts` and `smart-policies.ts` in `@rswim/domain-imports`, the top card of the same screens): the
owner uploads several files, a workbook with many sheets or a shared Google sheet (every tab, `fetchWorkbook`); header rules tell what each sheet holds (families, divers,
staff or nothing) and which column is which, and one Claude call (AI feature `import_sheets`, `ClaudeSheetReader`, or
`FakeSheetReader` with `RSWIM_IMPORT_AI_FAKE=1`) reads the sheets the rules could not tell, from names, headers and
digit-masked samples. Sheets are read the way schools keep them (`layout-policies.ts`, `shapeSheet`): the header row is
found by its words (a title above it is skipped; a sheet whose first row is already a person has none, columns `#1…`),
a roster laid out in sections ("קבוצת מתחילים | 16:20", "סוג מנוי | יום שני") gets a `קבוצה` column for the rows under
each section, empty numbered seats go, and each row keeps its number in the sheet (`rowNumbers`); the columns are then
checked against what they hold (`fitToContent`: a phone header over emails moves to the phones, a bare "שם מלא" next
to a parent's name is the child, a list with no headers reads child then parent). The import brain knows everything the system holds
(`IMPORT_CATALOG` in `@rswim/contracts`, `catalog-policies.ts`): a column that is no field of the sheet's kind (a
subscription type, a paid tick, a health declaration, an age) is placed by its header or by Claude (`elsewhere`) and
shown on the sheet as filled now or in a coming stage; `ContactTokens` turns phones, emails and ID numbers into
tokens (`[phone#1]`, the same across sheets) before anything goes to Claude. Claude then reads every row (stage ב׳ 1b, `row-policies.ts`,
`ClaudeRowReader` in `rows-ai.ts`, `FakeRowReader` with `RSWIM_IMPORT_AI_FAKE=1`): sheets of people with a column no
field takes, or a notes or group column, go in batches of 40 tokenised rows, six calls at once for at most 40 seconds
of the upload (1,500 rows at most); each row's facts (a note split by place: a form it waits for, a preferred day, a
subscription) come back with the tokens put back, sit on the sheet (`rowFacts`, `rowsRead`) for the owner to review,
and on saving whatever has no place of its own yet goes into the family's (diver's, staff member's) note
(`rowNote`: the notes column, each place column as "header: value", then the facts no such column gave), until the coming
stages fill their places. Stage ב׳ 2b fills the first places: a child with no group whose row asks for days or a
place (a waiting-list or preferred-time column, or such a fact) goes on the waiting list on saving (`rowWait`,
`weekdaysIn`, `PlannedChild.waitlist`; the program of its level, else the school's first active one; shown on the
review screen as `totals.waitlist`), and a sheet with no level column reads the level from a swimming-background
column (`rowLevel`). Stage ב׳ 2c: a child with an age and no birth date (an age column, or an age fact) gets an
approximate birth date, the middle of the year it could have been born in (`rowAge`, `dobFromAge`,
`PlannedChild.dobFromAge`, `totals.ageDob`); the age as written stays in the note. The review screen also lists the subscriptions the
files name (`rowPlan`, `subscriptionsOf`, `SmartPlan.subscriptions`: name, children, the price most were written with)
and counts the families marked paid (`rowPaid`, `totals.paid`); both stay in the family's note and billing is not
touched (no per-child plan exists: a price comes from the group's program). Stage ב׳ 3 makes one person of many rows: the same
child on several rows of a family (a roster, a sign-up form, a second group) is one child (`PlannedChild.moreRows`,
issue `sameChild`); each row fills what the others left blank (birth date, gender, level, group, a wait, an age), a
different birth date or level keeps the first and is shown (`conflictDob`, `conflictLevel`), and another group places
the child in both (`alsoGroups`, `secondGroup`). Two new families with the same child (its first and last name, and
its birth date or its group; a name alone is not enough) are one family whose parents were each written with their own
phone: the second family's parent becomes the second parent (`merges` why `child`, key `child:<row>`, issue
`mergedByChild`), the owner can keep them apart, and the brain asks about it like a join by name. Stage ב׳ 4 reads the same
Google sheet again: a draft keeps its link (`import_runs.source.link`), and the import screen offers the newest saved
one (`lastSheetImport`, `SmartResync`, `resyncSmartImportAction`) to read again; every tab is read afresh with the
owner's corrections from that read (`carryCorrections` in `sync-policies.ts`: her columns where the headers did not
change, else only the kind), into a new draft (`source.syncOf`) whose review screen says what changed (`syncChanges`,
`SmartSync`): new families, new children in families already in, and the families earlier reads of that link brought in
or joined (`created.households` and `source.seen`, `familiesFromLink`; an undone read counts for nothing) that the sheet
no longer has, shown only, nobody is removed. On a sheet read again a child already in the system whom the sheet places in one
other group than its one group today moves there on saving (`ImportContext.moves`, `ExistingFamily.seats`,
`PlannedFamily.moves`, issue `groupMoved`; `placeStudent` ends the old place and links the new one,
`created.moved`, undo deletes the new place and reopens the old); the owner keeps any child where it is (`move:<row>`
in `keepApart`), and any other difference (two groups in the sheet, none today) is only shown (`groupDiffers`). Stage ב׳ 5
learns from the owner's corrections: the sheets she corrected on saved (or saved and undone) smart imports
(`learnedFromImports`, `learnFrom` in `learn-policies.ts`, newest first) teach the kind of the same columns
(`columnsKey`) and each header's field per kind; an upload applies that before Claude and again after it
(`applyLearned` in the web app's `readSheets`), and the sheet card says what was read that way (`SmartSheet.taught`,
dropped when she corrects the sheet again). Other schools teach too (stage ב׳ 5b): on saving, the headers she gave a
field (words only: no number, date or hour, no row, no sheet name) go to the platform's database
(`import_header_lessons`, written only through `app.teach_import_headers`, `teachSharedHeaders`), and an upload reads
a header the way other schools taught it (`app.shared_import_headers`, `sharedHeaders`, `withShared`) only where at
least three schools gave it the same field and her own school taught nothing for it (`SmartSheet.taught.others`). Every sheet of a kind becomes one plan (a family in two sheets is one family); the owner corrects
each sheet on `/admin/import/<id>`, everything is saved in one transaction (team first) and undone within 24h
(`import_runs` provider `files`, kind `smart`). It also joins people (stage 2, `planFamilies` with
`ImportContext.families` from `existingFamilies`): a phone already in the school links the row to that household (new
children only, no balance, nothing written to GHL), a row whose phone is another row's second parent makes one family,
and a row without a phone joins the one family with the same parent name. Each join is listed with its reason
(`plan.merges`) and the owner keeps any apart (`keepApart`, kept in `import_runs.source.keepApart`). Group names in the
files (a group column, or a sheet or file named like "שלישי 17.00") are read into day, hour, place, level and instructor
(stage 3, `setup-policies.ts` + `setup.ts`): a group the school has at that day and hour places the children; the rest
are opened on saving (a new place gets a pool and opening hours, an existing one gets hours when none cover the group;
defaults `IMPORT_GROUP_DEFAULTS`), each on its own savepoint, and the owner can leave any closed (`setupChoice`,
`import_runs.source.setupOff`). Undo removes what was opened while nobody uses it. The brain follows the import (stage 4,
`brain.ts` + `brain-policies.ts`): what the plan only guessed (a join by the parent's name alone, an instructor read
from a first name) becomes `import_question` actions for the owner, on the review screen and on her approvals WhatsApp
(yes keeps the guess, no adds it to `keepApart` / `source.noStaff`); saving closes what is left, the done screen shows
what is still missing, and the brain proposes `import_followup` (the app's link, template `app_invite`, and new
standing orders) at the owner's levels. The handlers are registered in the web app (`lib/brain-modules.ts`) and the
worker (`functions/brain.ts`); the saved import enters the brain's memory as an event after the undo window. A sheet of
standing orders the families already have at the processor (kind `mandates`, swim schools; `mandate-policies.ts`; Grow
has no API that lists them, so the owner downloads the list) joins each row to a family by phone and records it with
provider `imported` (`IMPORTED_MANDATE_PROVIDER`): that family counts as signed, the processor keeps charging it by
itself. Who charges a family is one answer (`householdPaymentStatus`, policy `paymentStatusOf`: `ours`, `processor`,
`office` or `link`) that the run, dunning, the debts list, the parent's payments screen and the bots all read: a
`processor` family is never charged, sent a link or offered a new card (`assertFamilyMayBeAsked`), and leaves the
debts list; a family with that and one of ours at once is `office`: nothing is charged until the office marks the old
one cancelled at the processor (a new card never cancels it), listed on `/admin/money`. Saving such a list (and any later import of
old customers) flags the school's other families `households.processor_check = 'pending'` (`flagFamiliesToCheck`):
they may pay by one the list missed, so they are `office` too until the office marks them checked (family card or
`/admin/money`, `markProcessorChecked`); a school with no such list and families who join later are never flagged. The processor's own charges
enter through `recordProcessorCharge` (matched by `matchProcessorCharge`: the standing order's reference, else the one
family with the phone, and its sum; the rest goes to the office), waiting for the processor's report or notices.
Importing from other systems by their key (`docs/imports/ARBOX.md`, Arbox first): the owner pastes the system's key on
the import screen (`components/import-connect.tsx`); it is checked by surveying the business (`surveyArbox`), sealed in
`import_connections` (one row per system, `enc_key` opened only by the owner through `app.import_connection_key`) and
read inside her own request, never by the worker. The Arbox adapter (`arbox.ts` in `@rswim/integrations`) sends only
GETs on a closed list of paths. "Import from Arbox" reads the business (`readArboxBusiness`) into sheets
(`arbox-policies.ts`: families by phone, children by age, a group per regular class) and opens a smart-import draft.
Stage 3: open Arbox leads go onto the leads board with source `arbox` (`bringArboxLeads` in `@rswim/domain-crm`), and a read after a saved one reads Arbox again with the owner's corrections and shows what changed (`ARBOX_LINK`, `lastLinkImport`). The import screens open with "which system are you coming from?" (`components/import-source.tsx`, `?from=`, also linked from `/admin/onboarding`): export steps per system, then the Arbox key, the GHL page or the smart upload. Arbox is offered with `RSWIM_ARBOX_LIVE=1`, or a made-up Arbox with `RSWIM_ARBOX_FAKE=1` (a key
containing "bad" is refused).
Claude's allowance (SaaS stage 6): every Claude call reports its tokens (`trackUsage` in `@rswim/integrations`), each
piece of AI work is one row of `ai_usage` with its cost, and `plans.ai_monthly_actions` caps the month (`aiAllowance`
in `@rswim/domain-platform`); past the cap the copilot refuses, the parents' bot hands off and the worker skips Claude.
The owner sees the meter and what is connected on `/admin/connections` (`/dive/connections`). There she also picks the AI level
(`agent_settings.ai_level`: frugal, balanced, smart): it sets the model of the bot and of her assistant
(`aiModelFor`), and a cheaper level takes less of the allowance per answer (`aiActionTenths`). A question to her assistant takes
three times a bot answer (`AI_FEATURE_LEVEL_TENTHS`), and the assistant has its own month per plan
(`plans.copilot_monthly_questions` and `copilot_monthly_micros`, a cost ceiling; `copilotAllowance`): growth 300
questions and at most $30, Pro none. More is sold in packs paid at once (Pit 2026-12-26, `packs.ts` in `@rswim/domain-platform`, table `copilot_packs` with
`kind`): questions on `/admin/copilot` (`plans.copilot_pack_*`, growth 100 questions and $10 more for ₪49) and AI
actions beside the meter (`plans.ai_pack_*`, every plan 1,000 for ₪199), each three a month. Any owner may buy, saved
card or not (`mayBuyPack`; not while suspended or cancelled, nor a school with its own database): "buy" opens a
pending pack that `app.copilot_pack_fill` fills from the plan, the owner pays on the platform's one-time payment page
(`CardVault.createPurchase`: Cardcom `ChargeOnly`, or `/billing/buy/<id>/sandbox`), and only the verified callback
on `/api/webhooks/platform-purchase` with exactly the price marks it paid (`settlePack`); a paid pack adds to the month
(`copilotAllowance`, `aiAllowance`) and the worker's daily platform run issues its receipt (`issuePackDocument`).
Nothing goes on the monthly invoice (`platform_invoices.packs_agorot` stays 0).
WhatsApp track (`docs/whatsapp/PLAN.md`): a WhatsApp message from a number that is not a family, staff member or diver
opens a lead (`leads`, `@rswim/domain-crm` `leads.ts`; one list for swim and dive). Join requests, families, trial and
group seats and divers move it on through database triggers (`app.touch_lead`). The office works them on
`/admin/leads` (the club's front desk shows the same list) and answers on WhatsApp from the lead's page. With `comms.lead_bot_enabled` the parents' bot answers leads too
(`lead-bot.ts` in `@rswim/domain-copilot`): prices, programs and open places, collecting details one question at a time;
an optional module (lodging) joins it with `registerLeadBotModule`. It books a swim school's trial (`book_trial`, a brain
kind) and sends the sign-up link; the brain follows leads up at 10:00 (`lead_followup`: after the trial, or once when
they go quiet), trials are reminded the day before at 17:00, and `/admin/leads` shows the month's sources. The owner can connect the business's own number on Meta's Cloud API
(`/admin/integrations/whatsapp`, table `whatsapp_connections`, secrets sealed with the org's data key, webhook
`/api/webhooks/whatsapp/<connectionId>` signed with the app secret); the worker then sends through it, free text inside
WhatsApp's 24-hour window and the approved Meta template outside it (named per message on the templates screen), with
`RSWIM_MESSAGING_FAKE=1` on a fake that keeps the window rules. Or with one button (Meta's Embedded Signup on the
platform's own Meta app, `lib/meta-signup.ts`, `docs/whatsapp/PLAN.md`): the server exchanges Meta's code at once, the
connection gets `source = 'signup'`, the bot starts as suggestions, the worker (`comms-whatsapp-onboard`) subscribes,
registers and checks the number, and its messages arrive on the platform's one webhook `/api/webhooks/whatsapp`
(`META_APP_SECRET`, routed by number id); `RSWIM_META_SIGNUP_FAKE=1` finishes the button without Meta. A number kept on
the phone app (coexistence) also gets the app's contacts and 180 days of chats once (`whatsapp-app-sync.ts`: tables
`whatsapp_app_contacts`, `whatsapp_history`, owner only, apart from the inbox), and what the owner sends from the phone
app lands in the conversation. Going live (W10, `whatsapp-admin.ts`) is three steps on
that page (a club's is `/dive/whatsapp`; one component, `components/whatsapp/view.tsx`), asked by the owner and done by the worker: a connection check that also subscribes the business's webhook at
Meta, every message sent to Meta's review as a template (used only once approved; decisions synced every hour),
and a test message; with the fake, Meta is `FakeWhatsAppAdmin`. The bot's sign-up link is personal (`/i/<token>`, `lead-invite.ts`): the
person signs in with the invited phone and enters the school at once (`openInviteFamily` + `claim_by_phone`). Existing families (W6) ask the
bot to pay (a link for the open balance through the brain's `payment_link` level), for receipts, missing forms and
transport, and a family with a lesson tomorrow who owes forms gets `forms_reminder` at 17:00, once a week. A club's
registered diver gets the divers' bot (`diver-bot.ts`): coming dives, passes, missing forms, and booking a session
(a pass covers it, or the place is held with the link `/dive/me/pay/<bookingId>`). Every conversation sits on one screen
(`/admin/messages/chats`, `/dive/chats`; `chats.ts` in `@rswim/domain-comms`): the thread by phone, a reply, the bot's
last 30 days, and "I'm taking over" (`chat_holds`), which keeps every bot quiet for that number until it is given back. The bot in one place (`/admin/bot`, `/dive/bot`; `bot-setup.ts` in
`@rswim/domain-comms`, table `bot_settings`): one switch, off / suggests only / answers alone, and whom it answers
(families or divers, new customers). Once the owner saves there it wins over the policy's `comms.bot_enabled` /
`comms.lead_bot_enabled` (hidden on `/admin/policies`); "suggests only" holds every bot's words as `suggested` messages on
any route (Meta or GHL) and its WhatsApp actions wait (`commsRules().suggestOnly`, `botRulesFrom`); new customers open only
after the owner marked her personal contacts checked. The conversations list shows each chat's state (`chatState`) and
the chat has "I'll answer" / "You answer" / "Personal" buttons. Numbers that are
the owner's own friends and family go on the personal contacts list (`personal_contacts`, `personal.ts` in
`@rswim/domain-crm`, `/admin/messages/chats/personal`): their messages are never stored, open no lead and get no bot.

The smart import from GHL (feature A2, `smart-import.ts` and `smart-policies.ts` in `@rswim/domain-crm`, worker
`crm-smart-import`): the owner asks on the GHL page, the worker reads contacts, opportunities and the newest WhatsApp
conversations and sorts each contact (rules, then Claude with `ANTHROPIC_API_KEY` or `RSWIM_IMPORT_AI_FAKE=1`, AI feature
`import_contacts`), the owner corrects the draft on `/admin/integrations/ghl/import/<id>` (`/dive/ghl/import/<id>`) and
brings it in (families or divers, leads with source `ghl`, links without writing to GHL), undoable for 24 hours. A
business's own connection writes back to GHL only with `ghl_connections.write_back` on.
The ongoing sync (feature A4, `sync.ts` + `sync-policies.ts` in `@rswim/domain-crm`, worker `crm-ghl-sync` every half
hour): once the owner turns it on on the GHL page after a passed check (`ghl_connections.sync`; the first run only
notes the moment in `synced_at`), each run reads the contacts GHL changed since (`changedContacts`, newest first, at most
1,000): a contact linked to a parent updates it (`applyContactWebhook`), a parent with its phone or email is linked, a
lead on file is filled in and linked (`leads.ghl_contact_id`), personal contacts, staff and divers stay out, and anyone
else becomes a lead with source `ghl` and the stage of its opportunity. Every linked lead then follows its GHL pipeline
stage only when that place moved in GHL since the last look (`leads.ghl_stage`), never undoing the office's own move and
never to "joined". The run's result is `ghl_connections.sync_state` on the page. The same function runs the WhatsApp
catch-up for every business whose WhatsApp goes through GHL (`runGhlChatCatchUp` in `@rswim/domain-comms`): a
conversation whose last message came from the person after `chats_checked_at` is read like one GHL's workflow reported,
so a workflow that skipped it (re-entry off, paused) loses nothing. Nothing goes to GHL from either, except
the stage push (feature A4b, `push-policies.ts`, `ghl_connections.stage_map` + `stage_push`, migration 0120): the
owner maps lead stages to one pipeline the check found (stage ids in `summary.pipelines[].stageIds`) and turns it on
only with `write_back` and the sync on; each run then moves the GHL opportunity of every linked lead whose stage changed
here since the last run (`stage_changed_at` after `sync_state.at`, at most 200, won on joining when asked), records
the place in `ghl_stage` so the next run does not read it back, and never pushes a lead that only followed GHL.
`syncPipelineStage` uses the same map when it is on.
WhatsApp through GHL (`docs/whatsapp/GHL-BRIDGE.md`, the GHL bridge): any business connects its own GHL sub-account on
`/admin/integrations/ghl` or `/dive/ghl` (feature A1; the check also surveys contacts, pipelines, tags and WhatsApp
conversations into `ghl_connections.summary`), and runs WhatsApp through it only after the owner turns it on on the
WhatsApp page (`ghl_connections.whatsapp`, for a number already connected to WhatsApp inside GHL). That
business's connection (`ghl_connections`, location id + Private Integration token sealed with
the org's data key; `ghl-bridge.ts` in `@rswim/domain-comms`). A GHL workflow ("Customer Replied" on WhatsApp → Webhook) calls
`/api/webhooks/ghl/bridge/<connectionId>/<secret>` naming only the contact; the worker (`comms-ghl-bridge-pull`) reads the
conversation from GHL's API with the school's token, brings new WhatsApp messages into the inbox once, and keeps answers
someone else wrote in GHL (`ghl.foreign`; in live mode they hold the conversation). Sending goes through GHL with the same
token. A new bridge is in shadow mode: bot answers are `suggested` messages the office sends or drops on the conversations
screen, and brain actions from WhatsApp wait (`waitReason: 'shadow'`). `RSWIM_GHL_FAKE=1` reads an in-memory sub-account.
Templates through GHL: our setup pastes them in the sub-account named `aqua_<key>_<locale>` (`ghlTemplateDraft`) and
builds one workflow (trigger: tag `aqua_send` added; a branch per value of the contact field `aqua_template` sends that
template; then removes the tag), because GHL's public API can neither list nor send WhatsApp templates (tried live
2026-12-19). Outside the 24-hour window the GHL sender writes the values on the contact's `aqua_<variable>` fields and
the template's name on `aqua_template`, then takes `aqua_send` off and puts it on. The worker (`linkGhlTemplates`,
`comms-ghl-template-links` hourly and after a check) creates those contact fields.

Lodging (`docs/LODGING.md`, optional per business, `@rswim/domain-lodging`): rooms by kind with beds and private or shared
facilities, stays (dorms by the bed, overlaps refused in the database), `/admin/lodging` and `/dive/lodging` (today,
board, rooms, prices). The price list (`lodging_rates`, `prices.ts`) prices each night by season, weekend and Hebrew
holiday (from `@rswim/calendar`) with minimum stays; a stay keeps its booked price (`total_agorot`). A held booking waits
`hold_hours` for its deposit (`deposit_percent`), then frees its room by itself; the office records payments
(`lodging_payments`, append-only) or sends a payment link (checkout purpose `lodging_stay`, settled through the billing
intake's `onModulePaid` hook), and a paid deposit confirms the booking. A guest may pay the rest at the desk on arrival in cash or by card (`pay_at_arrival`, allowed per business, set per booking); the deposit still goes by link first, and today's screen and the morning brief show what to collect. A room or a dorm bed is closed for repair on dates with `blockRoom` (a stay with
source `block`). At 07:00 the worker (`lodging-morning-brief`) sends the day's check-ins, check-outs and rooms to prepare
on WhatsApp, and at 17:00 (`lodging-guest-reminders`) each guest arriving tomorrow gets the times, the arrival note and
a link for what is owed; the lead bot answers availability with `lodging_availability` and books with `lodging_book`
(brain kind `book_lodging`, run by the module's handler from `registerActionHandler`: the room held and the deposit link
sent to the lead).

Setup by our team: `/platform` shows each school's setup (`platform_school_setup()`, `setupProgress` in `@rswim/domain-platform`, eleven steps ticked from what it has) and a mail to its owner listing what to upload; `/admin/onboarding` shows her the same list with the way to the import, where the brain sorts her files. A new swim school's starter kit publishes a sample health declaration (`SWIM_STARTER_HEALTH_FORM`).
The WhatsApp scan (`whatsapp-scan.ts` + `whatsapp-scan-policies.ts` in `@rswim/domain-imports`, worker
`imports-whatsapp-scan`, `ClaudeWhatsappScanReader` in `whatsapp-scan-ai.ts`, AI features `whatsapp_scan` and
`whatsapp_faq`): once a school's WhatsApp is connected (its GHL sub-account's first passed check, or the phone app's
chats arriving, debounced 15 minutes by `imports-whatsapp-scan-auto`) the worker reads up to 1,500 of its newest chats
(long digit runs and emails masked) and leaves, for the owner's approval only: a smart-import draft of the children who
attend with a weekly slot (`rosterOfScan`, groups "<day> <HH:MM> <place>") and the business's recurring answers as
`bot_knowledge` suggestions with source `whatsapp` (`suggestScannedKnowledge`, "approve all" on the bot screen). It
starts by itself once per business; the owner scans again from `/admin/onboarding` (`import_runs` provider `whatsapp`,
kind `scan`). Nothing is sent to anyone.

Support access (`docs/PLATFORM-SUPPORT.md`): on `/platform` each school has "enter the school"; the platform admin works
in it as owner (a visit-long owner membership, `@rswim/domain-platform/support`, table `platform_support_sessions`)
under a red banner with the way out, and the school's audit log gets the entry, the exit and each saved form.
The console and entering a school need an authenticator-app code (`/me/security`), a visit ends by itself after an
hour, and the owner's home shows the week's visits.

A database per school (`docs/TENANT-DATABASES.md`): with the `/platform` switch on, a new school gets its own Supabase
project (worker `platform-provision-database`, Management API with `SUPABASE_ACCESS_TOKEN` + `SUPABASE_ORG_SLUG`, or a
local database with provider `local`). `DATABASE_URL` stays the platform's database (sign-in, schools, plans). Screens
use `withSession` (routes by school), the worker's `getDb()` is routed per run (`apps/worker/src/tenancy.ts`), and
lookups by public tokens use `acrossSchools`. Never call `db()` for a school's data in the web app: use `dbFor(orgId)`.

Freediving (`docs/FREEDIVING.md`): `organizations.vertical = 'freediving'` sends a club's people to `/dive` (owner,
manager, office, instructor, customer screens; `packages/domain/dive`). Dev personas **🤿 …** sign in to the seeded Eilat club.
New divers join a club from its link `/join/<slug>` (dev persona **נועם (צולל חדש)**) and upload their certification
cards for the desk to verify. Divers sign the club's forms (health, waiver, insurance) with uploads stored on the local disk with `RSWIM_FILES_FAKE=1`
(and on the live demo), or in Supabase Storage with `SUPABASE_SERVICE_ROLE_KEY` (bucket `RSWIM_FILES_BUCKET`).

Live demo (`docs/LIVE-DEMO.md`): `deploy/demo/Dockerfile` builds one container (Postgres, Inngest dev server, worker,
web) on fake data and fake providers with `RSWIM_DEMO_MODE=1` (persona sign-in in production builds, demo banner).
`pnpm --filter @rswim/seed demo:reset` drops and rebuilds its database; it refuses to run without `RSWIM_DEMO_MODE=1`.
Inngest allows at most 10 triggers per function (`apps/worker/test/functions.test.ts`).

## Database access, in one paragraph
Signed-in requests run as `authenticated` with JWT claims (`asUser`). Background jobs for one tenant run as
`rswim_system` with `app.org_id` set (`withOrg`, from `@rswim/db/service`): RLS still applies, so a job cannot touch
another tenant. Only genuinely cross-tenant plumbing (the outbox relay, seeding, migrations) uses the owner
connection (`asPlatform`). Role and permissions are read live from `memberships`, not trusted from the token.
Every new table needs RLS policies plus rows in `packages/db/test/rls/isolation.test.ts`; the suite fails if a table
has RLS disabled. Admin screens follow one pattern: a server action calls `runForm(fd, Schema, service)` from
`apps/web/src/lib/forms.ts`, which validates, runs the domain service as the user, and returns translated errors.

## Non-negotiable conventions
1. **Multi-tenant**: every tenant table has `organization_id uuid not null`, composite FKs `(organization_id, id)`, and RLS. Nothing bypasses RLS except platform plumbing via `asPlatform`.
2. **Money** is `integer` agorot (`amount_agorot`). Never floats. Currency ILS.
3. **Time**: store `timestamptz`; business logic runs in `Asia/Jerusalem`. Local dates (`date`) for lesson days and billing periods.
4. **Business rules are configuration**: prices, policies, cut-offs, makeup limits and pay rates live in versioned, effective-dated rows (`policy_sets`, `price_lists`, `pay_rules`). No literals in code.
5. **Pure policies**: rule logic lives in `packages/domain/*/policies.ts` as pure functions `(inputs, policyVersion) => decision + explanation`. Every stored decision records `policy_version_id`.
6. **Side effects only in workers**: a mutation writes its row(s) + an `outbox` row in one transaction. Messages, payments and syncs happen in the worker. Idempotency key on everything external.
7. **Ledger is append-only**: balances are derived. Corrections are new entries, never updates.
8. **Modules talk via services/events**, never by reading another module's tables directly.
9. **Hebrew/RTL first**: all user-facing strings via i18n (`he` default, `en` secondary). No hard-coded UI text.
10. TypeScript strict, no `any`, Zod at every boundary. Conventional commits.
11. **Never use real client data.** Seeds and fixtures are fake.
12. **Readable in light and dark mode.** `dark:` follows the device's dark mode. Tints (`bg-brand-50/100`) switch by
    themselves; text in the brand or a status colour uses `text-brand-ink`, `text-ok-ink`, `text-danger-ink`,
    `text-warn-ink` (freediving: `var(--dive-*-ink)`); white text sits on `brand-600/700`, `ok-strong`, `danger` or
    `--dive-*-strong`; text on a bright fill uses `text-on-bright`. `packages/ui/test/contrast.test.ts` checks the token
    pairs for every brand hue in both modes and blocks the old classes.

## Security plumbing to keep in step
- The browser's rules live in `apps/web/src/lib/security-headers.ts`. The content policy is report-only for now
  (`docs/DECISIONS.md`, 2026-11-30); a new outside source in the browser (a script, an image host, a frame, a fetch)
  is added there, and `e2e/security.spec.ts` fails when a screen steps outside the policy.
- An address that carries a key (a token in the path, the query or the fragment) is added to
  `apps/web/src/lib/scrub-url.ts`, which keeps it out of the error tracker and the logs.
- A file upload uses `FileField` with `UPLOAD_MAX_BYTES` (4 MB: the web host refuses a larger request).
- Signed-in users write events and audit entries only through `emit()` and `recordAudit()` (database functions
  `app.emit_event`, `app.write_audit`; migration 0095), never with a plain insert. The app does not use Supabase's
  Data API (all reads go through `asUser`), so it stays off; a school's slug, status and kind change only through the
  platform's own functions.
- Web code reaches the database through `asUser` / `asAnon` / `asSystem`; a bare `db().x()` is a lint error outside
  the few files listed in `apps/web/eslint.config.js`. Each request transaction has a 60s statement and 120s idle
  limit. The change history masks `enc_*`, `*_token`, `answers`, `signature` and `policy_number` values.
- Signed forms are stored sealed (0106): health answers (`form_submissions.enc_answers`, `dive_form_signatures.enc_*`),
  the drawn signature (the dive forms', and since 0130 a swim family's: `form_submissions.signer_name` + `enc_signature`;
  the portal requires it through `PortalSubmissionInput`, the office's paper and phone records stay without one) and the insurance policy number (only its last four stay readable) are encrypted under the
  school's forms key (`formsKey` in `@rswim/domain-core`, `app.forms_key()`), which any member's session may use and
  which opens nothing else. The app sends the plain values too so the database can check the form; the triggers keep
  only the sealed copy. Rows written without `RSWIM_MASTER_KEY` are sealed by the worker's nightly `forms-seal`.
- The helper tokens a business pastes elsewhere (`whatsapp_connections.verify_token`, `ghl_connections.hook_token`)
  are read only through `app.whatsapp_verify_token()` / `app.ghl_hook_token()`, which answer the owner alone (0100).

## Domain glossary
See `docs/DOMAIN_GLOSSARY.md`. Quick ones: makeup = השלמה, freeze = הקפאה, standing order = הוראת קבע, after-school = צהרון, camp = קייטנה, trial = שיעור ניסיון, regulations = תקנון, household = billing unit.

## Phase discipline
Start of a phase: write `docs/phases/PHASE-N.md`. End: tests green, `docs/STATUS.md` updated, demo script in `docs/demos/PHASE-N.md`. Ambiguity → pick a default, log it in `docs/DECISIONS.md`, keep going.
