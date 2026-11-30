# Status

| Phase | State | Notes |
|---|---|---|
| 0 Foundations | **Done**, merged | All three acceptance criteria pass |
| 1 Core data | **Done**, merged (PR #2) | Both acceptance criteria pass |
| 2 Scheduling engine | **Done**, merged (PR #3) | All three acceptance criteria pass |
| 3 Attendance, makeups, trials, forms | **Done**, merged (PR #4) | Both acceptance criteria pass |
| 4 Billing and collections | **Done**, merged (PR #5) | All four acceptance criteria pass (see below) |
| 5 Communications hub | **Done**, merged (PR #6) | All three acceptance criteria pass |
| 6 Staff ops and payroll | **Done**, merged (PR #7) | Both acceptance criteria pass (see below) |
| 7 Parent portal | **Done**, merged (PR #8) | The acceptance criterion passes (see below) |
| 8 Transport, courses & camps, institutions | **Done**, merged (PR #9) | The acceptance criterion passes (see below) |
| 9 Reports, venue migration, copilot | **Done**, merged (PR #10) | The acceptance criterion passes (see below) |
| 10 SaaS hardening | **Done** (PR #11) | The acceptance criterion passes (see below) |

## Connecting GHL and other systems (feature A1, 2026-11-28)

A1 any business connects its own GHL sub-account by itself (`/admin/integrations/ghl`, `/dive/ghl`, owner only): a
location id and a Private Integration token, sealed with the org's data key. The check also surveys the sub-account
(contacts, pipelines, tags, WhatsApp conversations, and any permission the token lacks) into `ghl_connections.summary`.
WhatsApp through GHL is a separate switch on the WhatsApp page (`ghl_connections.whatsapp`, mig 0090), open only after
a passed check, for a number already connected to WhatsApp inside GHL; until then the connection never sends or pulls.
The platform's per-school extra is retired. Proof: `packages/integrations/test/ghl-bridge.test.ts` (ghl.ts 100%),
`packages/seed/test/ghl-bridge.test.ts`, `packages/db/test/rls/isolation.test.ts`, `apps/web/e2e/ghl-connection.spec.ts`.
Not verified against a real GHL sub-account yet.

A2 the smart import (2026-11-29): the owner asks for a reading of the sub-account; the worker reads contacts,
opportunities and the newest WhatsApp conversations and sorts every contact (customer, lead, past customer, not relevant)
by rules and, if she allows, Claude; she corrects the draft and brings it in (families or divers, leads with their stage,
links for families on file), undoable for 24 hours, and nothing is written to GHL (`ghl_connections.write_back` is off by
default, mig 0091). Proof: `packages/domain/crm/test/smart-policies.test.ts` (100%),
`packages/integrations/test/contacts-ai.test.ts`, `packages/seed/test/ghl-smart-import.test.ts`,
`apps/web/e2e/ghl-connection.spec.ts`. Not verified against a real GHL sub-account yet.

## WhatsApp track (docs/whatsapp/PLAN.md)

W1 leads in one place: a new number on WhatsApp opens a lead by itself, one lead list for swim schools and
freediving clubs (`/admin/leads`, the club's front desk), and join requests, families, trials and group seats move a
lead on. Proof: `packages/domain/comms/test/leads.test.ts`, `packages/domain/crm/test/lead-policies.test.ts` (100%),
`apps/web/e2e/leads.spec.ts`.

W2 the bot answers a new customer (`comms.lead_bot_enabled`): prices, programs and open places from the business's
own data, its approved answers, the details it collects one question at a time on the lead, a person for sensitive
questions or whoever asks, and modules (lodging) adding their facts and tools. Proof:
`packages/domain/copilot/test/lead-bot-policies.test.ts` (100%), `packages/seed/test/lead-bot.test.ts` (swim and
dive demo tenants), `apps/web/e2e/leads.spec.ts`.

W3 the bot closes: it offers a swim school's trial lessons that fit the child and books the one chosen through the
brain (`book_trial`, by the owner's level), sends the trial fee link, and sends the sign-up link (swim and dive).
Proof: `packages/seed/test/lead-bot.test.ts` (waiting for the owner, booking alone with the fee link, the sign-up
link), `packages/domain/copilot/test/policies.test.ts`, `apps/web/e2e/leads.spec.ts`.

W4 follow-up and lead report: the day before a trial lesson the family gets a reminder (`trial_reminder`, 17:00);
at 10:00 the brain follows up new customers through its gate (`lead_followup`): an offer to continue the day after the
trial (or a new date when the child missed it) and one nudge to whoever went quiet after the bot answered. The evening
summary counts the day's new customers, and `/admin/leads` shows the month's sources (leads, trials, joined, rate).
Proof: `packages/seed/test/lead-followup.test.ts`, `packages/domain/copilot/test/lead-bot-policies.test.ts` (100%),
`packages/domain/crm/test/lead-policies.test.ts` (100%), `apps/web/e2e/leads.spec.ts`.

W5 Meta Cloud API direct (on fakes): the owner connects the business's own WhatsApp number
(`/admin/integrations/whatsapp`, secrets sealed), Meta's webhook (`/api/webhooks/whatsapp/<id>`, signed with the app
secret) brings messages into the inbox once and receipts onto the log, and the worker sends free text inside the
24-hour window and the approved Meta template outside it, or blocks the message as `outside_window`. Proof:
`packages/domain/comms/test/whatsapp.test.ts`, `packages/domain/comms/test/whatsapp-policies.test.ts` (100%),
`packages/integrations/test/messaging.test.ts`, `packages/db/test/rls/isolation.test.ts`, `apps/web/e2e/whatsapp.spec.ts`.

W6 (families) existing customers on WhatsApp: the parents' bot sends a payment link for the open balance through the
brain (once), the family's receipts with their links, the forms still to sign with the signing page, and each child's
transport; at 17:00 a family with a lesson tomorrow who owes forms gets a reminder, once a week at most. Proof:
`packages/seed/test/bot-customers.test.ts`, `packages/domain/copilot/test/bot-policies.test.ts`.

W6 (divers) a club's registered diver on WhatsApp: the bot lists what they can book, books the session they pick (a
pass covers it, or the place is held with a payment link), and answers about their coming dives, passes and missing
forms; the rest goes to the desk. Proof: `packages/seed/test/diver-bot.test.ts`,
`packages/domain/copilot/test/diver-bot-policies.test.ts` (100%).

## Freediving clubs (vertical)

A freediving club runs on the same platform with its own module and screens (`docs/FREEDIVING.md`): the owner's
bridge, the ops room, the front desk, the instructor's day in the water and the diver's own app, plus a network view
for the platform admin across swim schools and clubs. Seeded with the Eilat demo club and a small Haifa club.
Proof: `packages/domain/dive/test/policies.test.ts` (100% coverage of the rules), `packages/db/test/rls/dive.test.ts`
(roles and tenants), `apps/web/e2e/dive.spec.ts` (every role's screen and the main taps). Since then: payment
before a booking counts (Grow fake), the rules edited in a screen as dated versions (`/dive/rules`, owner and
manager), and a WhatsApp reminder the day before each booked dive (worker, 17:00).

## Freediving: the club's forms (health declaration, waiver, insurance)

Divers sign the health declaration, the waiver and their insurance details on their phone, or on the desk's tablet,
with a drawn signature; the office clears health declarations that answered "yes" to a flagged question; the owner
and the manager edit and publish the texts; every signed form has a printable copy; insurance has an end date the
club tracks (not asked, tracked or required, by rule). Details in `docs/FREEDIVING.md` (Forms).
Proof: `packages/db/test/rls/dive-forms.test.ts` (what the database stamps, who signs for whom, append-only, the
review, uploads), `packages/seed/test/dive-forms.test.ts` (the seed agrees with every file, signing online and at the
desk, clearing, publishing, the owner's feed), `packages/domain/dive/test/policies.test.ts` (100% of the new rules),
`packages/integrations/test/storage.test.ts`, `apps/web/e2e/dive-forms.spec.ts` (a diver renews her insurance with a
photo and her signature, a "yes" waits for the club, the office clears one and signs a waiver at the desk, the
manager publishes a new waiver). Not verified yet: Supabase Storage itself (no project yet; the adapter is tested
against a fake HTTP server).

## Freediving: joining the club on one's own

A diver joins a club from its link (`/join/<club>`): signs in with their phone, fills in their details and an
emergency contact, and lands on their first steps (card, health declaration, waiver, insurance, a first dive). They
upload a photo of their certification card; the desk verifies it (correcting the level if needed) and the diver's
level follows. Details in `docs/FREEDIVING.md` (Joining).
Proof: `packages/db/test/rls/dive-signup.test.ts` (who may join, what is created, closed clubs, staff, bad details,
cards pending until the office checks them once, the file follows), `packages/seed/test/dive-signup.test.ts` (the
seed's cards agree with every file, the demo newcomer joins, fills in details, uploads, the desk verifies),
`packages/domain/dive/test/policies.test.ts` (100% of `welcomeSteps`), `apps/web/e2e/dive-join.spec.ts` (a new
diver joins from his phone, adds his card and signs the waiver; the desk verifies a card). Not verified yet: real SMS
sign-up through Supabase (no project yet).

## Live demo (for selling)

A public demo that runs on fake data only: `docs/LIVE-DEMO.md` (Hebrew, for Pit) and `deploy/demo/`. One container
runs Postgres, the Inngest dev server, the worker and the web app; sign-in is a role picker, every provider is a fake,
and the data is rebuilt at boot, nightly and on request. Verified here: the image builds and runs, the owner's home
shows the neutral name and four insights, the worker registers with Inngest and drains the outbox, messages go to
the fake, a reset under a running app keeps it serving. Not yet hosted: needs Pit's Railway (or Render) account.

Found on the way: the worker had never been able to register with Inngest (one function had more than 10 triggers);
fixed, with a test.

## After Phase 10: owner insights (proactive alerts)

The command center opens with "מה כדאי לשים לב אליו": a feed of rule-based insights (a group emptying, families at
risk of leaving, families that asked to leave, old debts, a pool losing money, a waitlist big enough for a group,
trials with no sign-up, lessons with no instructor, an overloaded instructor), each with what to do and a link to the
screen. The worker refreshes it every morning at 06:30; Claude writes the explanation and next step when the worker
has `ANTHROPIC_API_KEY`. The owner can set an insight aside ("טופל / להסתיר"). Proof: `packages/domain/reports/test/insights.test.ts`
(100% coverage of the rules), `packages/seed/test/insights.test.ts` (the demo's 4 families at risk and 3 leaving),
`packages/integrations/test/insights.test.ts`, `apps/web/e2e/insights.spec.ts`. Not verified against the real Claude
API (no key here); the demo seed has no emptying group, so that rule is covered by unit tests only.

## Phase 10 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| A new swim school signs up, completes onboarding from templates, shows its own brand on its own domain, is held to its plan's limits and is billed by the platform | `apps/web/e2e/platform.spec.ts`: the newcomer persona (no school) opens "גלים (דמו)" on the starter plan with a 14-day trial, installs the marketplace's regulations, sample catalog and WhatsApp wording (the checklist ticks them), names the school "גלים" in coral and adds `galim.localhost`; the worker's domain check (fake DNS) verifies it and `galim.localhost/login` shows "גלים" in coral. The first venue is created and a second is refused with "התוכנית שלכם כוללת בריכה אחת בלבד…". The platform admin sees the school's usage, ends its trial, sets a declined standing order and runs billing: the invoice is issued, the fake Grow declines it, the school is past due and its owner sees the banner and the failed invoice; with a good standing order the same invoice is charged and the school is active again. Service level: `packages/db/test/rls/saas.test.ts`, `packages/seed/test/saas.test.ts`, and `packages/domain/platform/test/policies.test.ts` (100% coverage) | Pass |

Also: plan features hide reports, courses, transport, institutions and the copilot for plans without them (a direct
link lands on the plan page); a suspended school's office is locked to its plan page while parents and staff keep
working; schools share their own setup as templates that a platform admin reviews; the worker bills every school on
the 1st and runs a daily step for trials, suspensions and pending domains.

Totals on 2026-10-06: 667 unit/integration tests + 40 browser tests, all green. `lint`, `typecheck`, `format:check` clean.

## Phase 9 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| Migrating all groups from a closing venue to another produces a preview, personalized messages, and is reversible within 24h | `apps/web/e2e/migration.spec.ts`: the owner opens the wizard for the demo Gush Etzion pool, moves every group to the Jerusalem country club (one with no lead instructor for now), reads the per-child rule checks, the price line and one personal message per child, executes (every group is in Jerusalem, the worker's automation queues the families' messages), then reverts inside `migration.revert_hours` (24): the groups are back in Gush Etzion and the same number of "the change was cancelled" messages is queued. Service level: `packages/seed/test/migration.test.ts` (relocate and merge, a target without room is flagged, a new instructor through a shift change, the revert refused after the window, instructors kept away) | Pass |

Also: reports (revenue, venue profitability with rent and instructor cost, occupancy heatmap, churn by a now
required reason, trial funnel by source and branch, instructor KPIs) with CSV export
(`packages/seed/test/reports.test.ts`, `apps/web/e2e/reports.spec.ts`); the weekly digest built every Sunday at 07:00
by the worker; the owner copilot (Claude or the rules-based stand-in) that only proposes and runs confirmed actions
through the ordinary services, with undo for moves (`packages/seed/test/copilot.test.ts`,
`apps/web/e2e/copilot.spec.ts`); and the policies screen showing every section.

Totals on 2026-10-06: 637 unit/integration tests + 39 browser tests, all green. `lint`, `typecheck`, `format:check` clean.

## Phase 8 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| Parents receive "arrived at the pool" automatically when the escort taps check-in | `apps/web/e2e/transport.spec.ts` on a Pixel 7 viewport: the owner opens today's run of the demo route if today is not its day, the escort persona marks יואב on board and taps "יצאנו מבית הספר" and "הגענו לבריכה", the worker's automation step queues exactly one message (template `transport_arrived_pool`) to his mother, the office sees it in the message log and the parent's child card shows the stage. Service level: `packages/domain/comms/test/transport.test.ts` (only children on board are messaged, a stale tap messages nobody, the database refuses backdating and another escort's or another day's run, a family sees only its own child) | Pass |

Also: in-water time per run against the lesson and a monthly report; intensive courses and camp weeks as cohorts
with their own regulations, capacity, closing date and a camp staff ratio, billed once per cohort, with a printable
roster; institutions with contracts, monthly invoices from the roster (per child, per lesson held or fixed),
printed tax invoices and receipts (fake provider), partial payments and overdue tracking, an attendance report, and
families not billed for institution-paid groups (`packages/domain/billing/test/institutions.test.ts`,
`apps/web/e2e/courses.spec.ts`).

Totals on 2026-10-06: 575 unit/integration tests + 34 browser tests, all green. `lint`, `typecheck`, `format:check` clean.

## Phase 7 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| A parent completes absence → makeup booking → receipt download on a phone in under 60 seconds total | `apps/web/e2e/portal.spec.ts` AC on a Pixel 7 viewport: the parent persona opens **לו״ז**, taps "לא נגיע" on a lesson two or more days out, the worker's step decides the notice by the regulations and issues the credit, the parent opens it from the family home, books the first offered makeup, opens **תשלומים**, opens a receipt and downloads it. The whole flow, sign-in included, is measured: 2.5 s locally, asserted under 60 s | Pass |

Also: a child card (progress by level with the skills achieved, next lessons, freeze and leave requests with their
outcome), the companion pass with a QR code checked by a public page (valid today, expired, forged), freeze and
leave requests decided by the worker with the office's rules (`packages/domain/billing/test/portal.test.ts`: the
database stamps who and when and refuses forged outcomes, another family sees nothing), and fake-provider receipts
for September's payments in the seed.

Totals on 2026-10-04: 536 unit/integration tests + 32 browser tests, all green. `lint`, `typecheck`, `format:check`
clean.

## Phase 6 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| Payroll for a hybrid instructor produces a payslip part (groups) and a transfer part (privates) matching hand-calculated fixtures | `packages/domain/payroll/test/policies.test.ts`: the hand-worked month (per-hour groups at two venues, per-session privates, travel once per day and venue, a bonus) gives exactly 440.00 ₪ on the payslip and 360.00 ₪ by transfer, every line with its rule's explanation; rule specificity, per-head pay, pension streaks with retro and sick-leave accrual cover every branch (100% on `policies.ts`). `services.test.ts` AC1 drafts the same month from real sessions and private slots and gets the same agorot, then a dispute blocks approval, the owner's correction lands on the payslip, approval locks the month (database trigger) and accrues sick leave, the instructor sees only their own approved statement, and the XLSX totals match. `apps/web/e2e/staffops.spec.ts` AC1: the owner sees אסף's two parts on **שכר**, approval is refused while דני's dispute is open, closes it on **שעות**, approves, and the accountant downloads the spreadsheet | Pass |
| Substitute offers go out in waves and lock on the first accept | `packages/domain/scheduling/test/substitutes.test.ts`: five qualified instructors are offered 2, 2 and 1 per wave as each wave times out, then the request is unfilled; two instructors accepting at the same moment on separate connections leave exactly one assignment (row lock plus a partial unique index), the others' offers are withdrawn, and the worker's apply puts the substitute on the lesson and emits `scheduling.staff_changed` once. `staffops.spec.ts` AC2: the instructor persona takes the seeded offer in the app and the office sees "מלמד/ת: נועה" | Pass |

Also: instructors confirm or dispute their month in the app, statements show only approved months (adjustments
stay hidden until then), next month's staffing gaps merged by venue, day and hours, and a recruiting pipeline with
a scorecard, a talent pool and a ready job post.

Totals on 2026-10-04: 527 unit/integration tests + 29 browser tests, all green. `lint`, `typecheck`, `format:check`
clean. Coverage stays 100% on the pure policy modules, now including `domain-payroll`.

## Phase 5 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| "דניאל לא יגיע היום" from a known guardian becomes a pre-filled absence action in under 5 seconds | `apps/web/e2e/messaging.spec.ts`: a signed GHL InboundMessage webhook from a fake guardian's phone ("‹name› לא יגיע ב-‹date›") is answered with the draft action already created, measured under 5 s; the owner sees it in **הודעות › תיבה נכנסת** with the child, group, date and time filled in, taps approve once, and the absence is recorded on the WhatsApp channel. Service level: `packages/domain/comms/test/services.test.ts` AC1 (intake to draft time, approval through the attendance rules, the confirmation automation, duplicate webhooks dropped), plus every triage route (two children, no lesson, complaint, unknown sender, staff) | Pass |
| Nothing is sent on Shabbat | `packages/domain/comms/test/policies.test.ts`: a fast-check property over random instants in 2026–2027 shows `sendDecision` never sends inside a rest window (candle lighting − 30 min to havdalah + 30 min, Yom Tov included), and unit cases for quiet hours, a window running into quiet hours, and Rosh Hashana into Shabbat. `services.test.ts` AC2: a message queued Friday 9.10.2026 at 17:30 is held with the reason and sent only at the window's end; the dispatcher re-checks at send time | Pass |
| Every outbound message is logged | `services.test.ts` AC3: opted out, no phone, a missing variable and a switched-off template are each a blocked row with the reason; a provider failure retries three times then is marked failed; every provider call has a row with the provider's id; the database refuses to change a sent or blocked row's text, phone or status | Pass |

Also: automations for the Phase 2–4 events (trial booked, makeup booked, instructor change, closure, payment link,
dunning, freeze approved, cancellation), the holiday notice before Pesach's Chol HaMoed, broadcasts by venue, group,
program or families who owe, editable templates, and RLS (a parent reads only their household's messages; an
instructor reads none).

## Phase 4 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| Property-based tests on the billing rules | `packages/domain/billing/test/policies.test.ts`: nine fast-check properties: the cancellation cut-off is decided by the Israel date; proration never exceeds the price and more lessons never cost less; a seat never costs more than the month's price or less than nothing; the sibling discount is never negative or above the charge, and the most expensive child pays in full; a statement totals its rounded lines; dunning never exceeds its retries and every open case escalates on time; the balance is the same in any order and equals unpaid minus paid ahead; a reversal restores the balance; receipts always add up to the payment. Unit cases cover every other branch. 100% statements and branches on `policies.ts` | Pass |
| The pre-run review flags a charge without an enrollment, an enrollment without a charge, and a duplicate mandate | `apps/web/e2e/billing.spec.ts` AC2 (UI only): the owner opens the October draft and sees "חיוב בלי רישום · הוראת קבע פעילה בלי אף מקום בקבוצה", "רישום בלי חיוב · אין מחיר במחירון לתוכנית הזו" and "הוראת קבע כפולה · 2 הוראות קבע פעילות למשפחה אחת", each family's lines with their reasons next to last month's total. Service level: `services.test.ts` AC2 drafts September over fixtures with each case (plus proration by a freeze, the sibling discount, last month's therapy, a missing standing order), redrafts, posts and locks | Pass |
| A failed charge triggers the dunning sequence | `services.test.ts` AC3: collection charges each standing order once (a family without one gets a payment link), the Grow webhook settles one charge and declines another, the declined family's case opens with the update-card step, retries on the policy's days, escalates to the owner after ten days and closes when paid. `billing.spec.ts` AC3: the seeded declined card sits on the debts dashboard with "תיק גבייה: פתוח" | Pass |
| A reimbursement receipt contains the wording, ID, dates and payment method | `services.test.ts` AC4: the paid link's invoice-receipt sent to the fake Green Invoice carries the Ministry of Defense wording, "ת.ז. 000000018", each lesson date and "כרטיס אשראי", one document per month; the ID is stored encrypted (only the last four digits readable, parents can't select it). A profile that needs an ID with none on file stores a failed document saying why | Pass |

Also through the UI: the office records a cash payment on a family card and the balance drops, and a parent sees
their balance, standing order and history on **תשלומים**.

Totals on 2026-10-02: 415 unit/integration tests + 24 browser tests, all green. `lint`, `typecheck`, `format:check`
clean. Coverage stays 100% on the pure policy modules, now including `domain-billing` policies and the Grow and fake
provider adapters.

## Phase 3 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| A 13h-before absence yields a credit expiring at the end of the month; an 11h one doesn't | `apps/web/e2e/attendance.spec.ts` AC1 (UI only): the owner records two WhatsApp notices for a lesson of בנים דולפין, received 13h and 11h before it. The form answers "ההודעה התקבלה 13 שעות ו-0 דקות לפני השיעור (נדרשות לפחות 12 שעות) · נפתחה השלמה" and "…רק 11 שעות… · הודעה מאוחרת לא מזכה בהשלמה"; the makeups screen shows the first credit valid until the last day of the lesson's month and no credit for the second. Service level: `packages/domain/attendance/test/services.test.ts` (policy version recorded, parents' notices wait for the worker), and the boundaries (12h00 is timely, the monthly cap, the 24h private rule, makeups off) in `policies.test.ts` | Pass |
| A 3-day venue closure issues credits to every affected active student, opens makeup windows and produces an uptake report | `attendance.spec.ts` AC2: the owner closes Gush Etzion Tuesday to Thursday, the preview lists every lesson and child (frozen children and trials get none, with the reason), opening it cancels the lessons, issues one credit per lost lesson usable from the day after the closure to the deadline, and the uptake report counts them per group. Service level: the same workflow plus booking, the last seat, closing with `expire` and `convert_to_credit`, and nightly expiry | Pass |

Also through the UI: the instructor marks attendance in one tap, a mark made offline is queued and synced when the
phone is back online, and a parent reports an absence and accepts a form in the portal.

Totals on 2026-10-02: 339 unit/integration tests + 20 browser tests, all green. `lint`, `typecheck`, `format:check`
clean. Coverage stays 100% on the pure policy modules, now including `domain-attendance` and `domain-enrollment`.

## Phase 2 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| Generating a term skips Chol HaMoed | `apps/web/e2e/scheduling.spec.ts` AC1 (UI only): a 20.9–10.10.2026 course term is generated and the report lists 28.9 and 30.9 as חול המועד (and 21.9 as יום כיפור). Service level: `packages/domain/scheduling/test/services.test.ts`, plus the run report, re-run idempotency, venue closures and calendar overrides | Pass |
| Dragging a girl into a boys-only window is blocked with a clear Hebrew reason | `scheduling.spec.ts` AC2 on desktop (real drag and drop) and on a phone ("move to"): the sheet says "‹name› בת, והבריכה בשעה הזו פתוחה רק לגברים ובנים" and offers no confirm; nothing moves. Service level: the same refusal from `placeStudent`, and the pure rule in `policies.test.ts` | Pass |
| Instructor shift changes require acceptance | `scheduling.spec.ts` AC3: the owner asks to move a group to Noa, the group keeps its instructor, Noa accepts in the instructor app, the owner sees it accepted. Service level: only the respondent can answer (RLS + trigger, forged updates refused), the worker applies an accepted change, `scheduling.staff_changed` is emitted only then, unanswered changes escalate | Pass |

Totals on 2026-10-02: 282 unit/integration tests + 16 browser tests, all green. `lint`, `typecheck`, `format:check`
clean. Coverage stays 100% on the pure policy modules, now including `domain-scheduling` policies and `calendar`.

## Phase 1 acceptance criteria

| Criterion | Proof | Result |
|---|---|---|
| The owner configures Har Homa with gender windows and two price lists effective on different dates | `apps/web/e2e/core-setup.spec.ts` (Pixel 7, UI only): venue, pool with 4 lanes, women/girls Monday and men/boys Wednesday windows, an overlapping window refused, a 1 Sep list at ₪330 published and locked, a 1 Jan version at ₪350, price check answers ₪330 on 15.10.2026 and ₪350 on 15.1.2027. Same path at service level in `packages/domain/settings/test/services.test.ts` | Pass |
| GHL contacts are imported and linked without duplicates | `packages/domain/crm/test/import.test.ts`: a fake 14-contact fixture imported twice (second run changes nothing), duplicates inside GHL reported, phone formats normalised, OS edits pushed once, GHL webhook updates applied without echo. `webhook.test.ts`: webhook stored once per id, routed by location | Pass |

Totals on 2026-10-02: 230 unit/integration tests + 12 browser tests, all green. `lint`, `typecheck`, `format:check`
clean. Coverage stays 100% on the pure policy modules (`contracts`, `domain-settings`, `domain-venues`,
`domain-staff`, `domain-crm` policies, `integrations`).

## Phase 0 acceptance criteria (for reference)

| Criterion | Proof | Result |
|---|---|---|
| Three role-based shells render RTL on mobile | `apps/web/e2e/shells.spec.ts` (Pixel 7 Chromium): `dir="rtl"`, `lang="he"`, no sideways overflow, bottom nav starts on the right, 44px targets, screenshot baselines | 11 / 11 pass |
| RLS proves tenant & role isolation | `packages/db/test/rls/isolation.test.ts`: two orgs × 7 roles over every tenant table, forged org claim, suspended member, worker scope, sensitive columns, audit, access-token hook | 38 / 38 pass |
| Outbox delivers a test event exactly once | `packages/domain/core/test/outbox.test.ts`: crash after send then redelivery → one effect; idempotent emit; rollback emits nothing; dead-letter after max attempts | 9 / 9 pass |

Totals on 2026-10-01: 107 unit/integration tests + 11 browser tests, all green. `lint`, `typecheck`, `format:check` and `build` clean.
Coverage is 100% (statements and branches) on `money`, `contracts`, `calendar` and `domain-core`.

## Not verified yet
- Against a real LeadYourWay (GHL) location: the HTTP client follows the public API v2 description and is tested
  with a fake. Connecting needs a private integration token (`GHL_API_TOKEN`) and the location id from Pit, and the
  webhook needs `GHL_WEBHOOK_PUBLIC_KEY`.
- Against a real Supabase project: the access-token hook, SMS OTP and password sign-in are tested at the SQL and unit level, and the shells via the local demo login, but no hosted Supabase project exists yet.
- The Inngest worker has not run against Inngest Cloud or the Inngest dev server; relay and consumer logic is tested directly.

- Against real Grow and Green Invoice accounts: payments, links, refunds, webhooks and receipts run against fakes
  (`RSWIM_GROW_FAKE=1`, `RSWIM_INVOICING_FAKE=1`). Connecting them needs Pit's account details; the webhook needs
  `GROW_WEBHOOK_SECRET`. Without a provider the worker leaves billing events unconsumed and logs it.

- The parent's absence notice is classified by the worker (`attendance-process-absence`); without the worker running
  it stays "ההודעה התקבלה" until the nightly safety net or the next worker start.

## Next
Phase 5: messaging (WhatsApp and SMS through the outbox: absence answers, makeup offers, payment links, the
update-card step of dunning, schedule changes).

## Screens completed after the phases (2026-11)

- Instructor profile (`/instructor/profile`): details, regular groups, certifications with expiry warnings, the
  availability and time off the instructor keeps themselves, and current rates. Proof: `e2e/staffops.spec.ts`.
- Families book private lessons from the portal (`/parent/book`): the office ticks "open to families" on a slot;
  families book their own children and cancel up to 24 hours before (definer functions, migration 0038). Proof:
  `packages/db/test/rls/portal-slots.test.ts`, `e2e/portal.spec.ts`.
- Freediving rules editor and day-before reminders: `packages/domain/dive/test/rules.test.ts`,
  `packages/db/test/rls/dive-rules.test.ts`, `e2e/dive-rules.spec.ts`, `packages/domain/comms/test/dive-reminder.test.ts`.

## The business brain, stage 1 (engine)

The owner decides per kind of action how much the AI does on its own (off, suggest, approve, auto), with ready-made
profiles, caps and a stop switch; everything it proposes or does lands in one journal with undo
(`docs/AI-BRAIN.md`). The owner's chat now runs through the gate, and also sends payment links. Screens:
`/admin/brain`, `/admin/brain/journal`, and the "waiting for you" card on the owner's home.
Proof: `packages/domain/copilot/test/agent-policies.test.ts` (100% of the gate), `packages/seed/test/copilot.test.ts`
(careful by default, autopilot runs and undoes a move, payment links under and over the cap, free text never alone,
paused, off, the daily cap, ceilings, owner only, audited), `packages/db/test/rls/isolation.test.ts`,
`apps/web/e2e/brain.spec.ts`. Not verified yet: real Claude choosing the tools (runs on the rules-based fake here).

## The business brain, stage 2 (the parents' bot acts)

The parents' WhatsApp bot records absences, books makeups and asks for freezes through the brain's gate, each at the
owner's level: at once, waiting for her approval (the family is told), or handed to the office when off. Every action
lands in the brain's journal with the family's message; makeup bookings and freezes can be undone. The bot screen shows
what the bot did. Proof: `packages/domain/copilot/test/bot-policies.test.ts`, `policies.test.ts` (100%),
`packages/seed/test/bot-actions.test.ts` (absence alone under careful, makeup waits then runs on the owner's tap and is
undone, freeze alone and undone, off leaves the inbox draft, another family's child refused), `apps/web/e2e/bot.spec.ts`.
Not verified yet: real Claude choosing the tools (rules-based fake here).

## The business brain, stage 3 (requests from the owner and the instructors)

The owner's chat cancels lessons on a day or a range (a closure event, always on her approval) and asks for substitutes.
An instructor's WhatsApp ("אני חולה היום") opens a substitute search per lesson they lead that day. Waiting actions a
family or an instructor asked for go to the owner's WhatsApp with a number; "כן N" / "לא N" from her approvals number
(set on `/admin/brain`) decides them. Proof: `packages/domain/copilot/test/agent-policies.test.ts`, `policies.test.ts`
(100%), `packages/seed/test/brain-staff.test.ts` (instructor's message → waiting searches and approval messages, "כן"
runs as the owner and undo withdraws, "לא" drops, the parents' bot skips the answer, chat substitutes, chat cancels a
day only after confirming), `apps/web/e2e/brain.spec.ts`. Not verified yet: real WhatsApp through GHL (fake provider
here) and real Claude choosing the new tools.

## The business brain, stage 4 (the daily rounds)

At 07:00 the brain turns old debts into payment links and uncovered lessons into instructor searches through its gate
(waiting for the owner, and her WhatsApp, under the careful profile); at 20:00 the approvals number gets a summary of
the day. Proof: `packages/domain/copilot/test/agent-policies.test.ts` (100%), `packages/seed/test/brain-rounds.test.ts`
(off proposes nothing, an old debt and a gap become waiting actions sent to WhatsApp, nothing repeats the next morning,
the summary goes once and not when off or without a number). Not verified yet: the crons on a real Inngest account.

## The business brain, stage 5 (memory)

The brain keeps every month's facts (places, joined and left, lessons, absences, trials, money), records what happened
(closures, substitute searches, new price lists, groups opened and closed) and keeps what the owner asks it to remember
from the chat, WhatsApp or `/admin/brain/memory`; the chat answers "how was April" and "what do you remember about…"
from it. Proof: `packages/domain/copilot/test/memory-policies.test.ts` and `packages/domain/reports/test/months.test.ts`
(100%), `packages/seed/test/brain-memory.test.ts` (months kept once and the running month daily, a closure recorded
once, notes by chat / WhatsApp / screen, the chat's month and recall answers, archive, nothing for the office),
`apps/web/e2e/brain.spec.ts` (memory page). Not verified yet: real Claude choosing the memory tools, and a year of real
history (comparisons with last year show once a month a year back is kept).

## The business brain, stage 6 (learning the owner)

The brain reads the owner's decisions of the last 90 days and suggests, on `/admin/brain`, running alone what she
approves nearly every time and asking her again what she takes back; nothing changes until she accepts, and a declined
suggestion is quiet for a month. She can say why she drops a proposal (a tap, or "לא 12 מקרה מיוחד" on WhatsApp), and
the morning check stops asking those families and proposing links she called too small. Sundays at 09:00 her WhatsApp
hears what it learned. Proof: `packages/domain/copilot/test/learning-policies.test.ts` and `agent-policies.test.ts`
(100%), `packages/seed/test/brain-learning.test.ts` (suggest, accept, decline, reasons from WhatsApp, the morning check
listens, the weekly message, nothing for the office), `apps/web/e2e/brain.spec.ts` (drop as too small, the learning
card). Not verified yet: months of real decisions (the demo school has no decision history, so the card starts empty).

## Payments through the business's own processor (2026-11-04)

The owner connects the business's processor (Grow, Cardcom, Tranzila, PayPlus) with its API keys, sealed; families
pay their balance by card or Bit or set up a standing order in one tap, divers pay bookings and passes by card or Bit,
and office payment links open the business's payment page. Proof: `packages/domain/billing/test/checkout.test.ts`
(keys unreadable by every signed-in role, Bit payment settles with its receipt request, forged/duplicate/wrong-amount
callbacks change nothing, a standing order set up and then charged by the run, a link becomes a checkout, disconnect),
`packages/integrations/test/gateways.test.ts`, `apps/web/e2e/payments.spec.ts` and the dive payment E2E tests. Not
verified yet: any real processor; every processor runs as the sandboxed demo processor (docs/PAYMENTS.md).

## A database per school (2026-11-06)
- Verified (tests, local Postgres): sign-up with the switch on records the request; the worker's steps create a
  database, run every migration, seed the school (row, plans, subscription, data key, owner, defaults) and mark it
  ready; the router serves the school from it and refuses the shared one meanwhile; a family joining in the school's
  database gets a token for the school through the directory; plan changes reach the school; sweeps see every
  database; worker routing (events, sweeps with prefixed step ids, platform-only functions); the Supabase adapter
  against the API's documented shapes.
- Not verified: the real Supabase Management API (needs Pit's access token and organization slug), the session-mode
  pooler from the hosting provider, Supabase Auth's hook reading `directory_memberships` in production, and the
  `/preparing` screen in a browser (no E2E: the E2E database stays shared).

## One sign-in for everyone, store launch stage 3 (2026-11-13)
- Verified (tests, local Postgres + E2E): every role lands on its own screen from the same sign-in; a person in two
  schools lists both, switches with a tap and lands on the right screen for their role there; nobody can switch into
  a school they don't belong to or a suspended membership; a newcomer with no place gets the front door and a pasted
  school link opens the club's join page. See docs/store/PLAN.md.
- Not verified: the switch's token refresh against real Supabase Auth (no Supabase project yet).

## Production infrastructure, SaaS stage 1 (2026-11-13)
- Verified (tests, local Postgres, local run): the production seed writes the three plans at the approved prices and
  the starter regulations, with no school and no person, and runs again without duplicating
  (`packages/seed/test/production.test.ts`); migrations take an advisory lock; deleting a term clears only
  `sessions.term_id` (the seed re-run flake); the worker answers `/health` with its database state and serves
  `/api/inngest`; the web app's `/api/health` answers 503 when the database is down; persona sign-in is off whenever
  `RSWIM_ENV` is staging or production (`apps/web/src/lib/auth/dev.test.ts`); the backup/restore drill restores the
  demo database with identical row counts; the web app builds with Sentry wired (off without a DSN).
- In CI: both production containers build on every pull request, and the worker container starts against an empty
  Postgres, migrates, seeds the plans and answers `/health`.
- Not verified: anything on a real host (no Supabase, Vercel, Railway, Inngest Cloud, Sentry or Twilio account yet).
  Setup steps and the full variable list: `docs/saas/DEPLOY.md`.

## Self sign-up and the product brand, SaaS stage 2 (2026-11-14)
- The platform calls itself Aqua Swim from one place (`PRODUCT` in `@rswim/contracts`): app title, sign-in, the
  shell's fallback name, platform invoices and payroll exports.
- A visitor on the platform's address sees a landing page with the live prices (`public.public_plans()`, readable
  without signing in; the plans table itself stays closed). A school's own address and the live demo still open on
  sign-in.
- `/signup`: name, email, password and consent. With Supabase the account waits for the email link
  (`/auth/confirm`, then `/onboarding`); without Supabase (local runs, E2E) a real `auth.users` row and a stand-in
  cookie carry the same way. Refused where persona sign-in is off and Supabase is missing.
- `/onboarding` asks for the kind of business: a swim school lands on its setup checklist, a freediving club in
  `/dive`. `create_school` takes the vertical (migration 0055) and refuses anything else.
- Verified: RLS tests (vertical, anon price list, anon can't open a school), auth unit tests, E2E
  `e2e/signup.spec.ts` (landing → sign-up → swim school; → freediving club; taken email and missing consent; the
  sign-in link) and the existing `platform.spec.ts`.
- Not verified: the real confirmation email (needs Supabase + Resend). Card capture at sign-up came in stage 3. Terms of
  use and privacy policy pages come with the lawyer (stage 7); the consent box links to nothing yet.

## Claude's allowance per school and one connections screen, SaaS stage 6 (first part, 2026-11-17)
- Every Claude call reports its tokens (`@rswim/integrations` `usage.ts`, `trackUsage`), and each piece of AI work is
  one "AI action": a row of `ai_usage` (migration 0061) with the feature, model, tokens and its cost in millionths of a
  dollar at the price list in `@rswim/contracts` `ai.ts`. Append-only; the owner and admins read it, any staff
  member's work and the worker add to it.
- The plans carry the approved monthly AI actions (`plans.ai_monthly_actions`: starter 300, growth 2,000, pro 3,000).
  `aiAllowance` counts the month (Asia/Jerusalem); from 80% the owner is warned, at the cap the copilot refuses
  (`platform.errors.aiCap`), the parents' bot hands the family to the office (handoff reason `ai_cap`), the worker
  skips Claude's triage and insight notes (the rules still run), and an import's columns are placed by the rules only.
- Models per feature (decision 8; since 2026-11-20 the owner's AI level picks the first two): copilot and parents' bot on Opus, morning insight notes on Sonnet, message triage
  and import columns on Haiku.
- The brain (`/admin/brain`) is on every plan now; the owner's chat copilot stays on pro; the parents' bot is a plan
  feature (`parent_bot`, growth and pro), per the approved price list.
- The AI meter (month's actions against the plan, by feature) is on the plan page, the brain page and the new
  connections screen `/admin/connections` (and `/dive/connections` for a club's owner): WhatsApp, payments, receipts
  (marked "coming soon"), the parents' bot, AI triage, and the meter, each with a link to the screen that fixes it.
- Verified: `packages/contracts/test/ai.test.ts`, `packages/integrations/test/usage.test.ts`, `aiBudget` at 100% in
  `packages/domain/platform`, `packages/seed/test/ai-allowance.test.ts` (cost recorded, admin reads and instructor
  does not, warn at 8 of 10, copilot refused and bot handed off at the cap, append-only), the RLS suite, E2E
  `connections.spec.ts`. Not verified against the real Claude API (no key here).
- Still in stage 6, waiting on Pit's accounts: WhatsApp Embedded Signup (Meta app review), the first real processor
  adapter (a processor's sandbox), Green Invoice per business (a Morning key). The bot for divers needs inbound
  messages matched to divers first and is the next part.

## Importing from the previous system, SaaS stage 5 (2026-11-17)
- `/admin/import` (swim: families, team) and `/dive/import` (club: divers, team), linked from "more", the first-steps
  screen and the club's setup. The owner uploads an Excel (.xlsx) or CSV file (UTF-8 or Hebrew Windows encoding;
  comma, semicolon or tab) or pastes a Google Sheets link shared by link, up to 3,000 rows and 5 MB
  (`@rswim/domain-imports`).
- Columns are placed by Hebrew and English header rules; with `ANTHROPIC_API_KEY` the columns the rules could not
  place go to Claude (Haiku), which sees only the headers and two samples per column with every digit masked. The
  owner corrects any column before the preview.
- The preview shows what will come in and every row's problem before anything is saved: a missing name, no valid
  phone or email, a bad phone, date, amount, gender or level, a level or group the school does not have, a phone
  already in the system, a person twice in the file. Rows with an error stay out, rows with a warning come in
  without that value. Rows of the same family (same phone, else email) become one family with its children.
- Saving creates families (parents, a second parent, children placed in their groups when the group takes them, the
  balance as one ledger entry from source `import`), divers or team members in one transaction, so a plan limit or
  any failure saves nothing. The file's rows are dropped once saved or dropped, and after a week as a draft.
- Undo within 24 hours removes what the import created unless it has been used since (enrolment kept aside: a
  lesson, a payment, a message thread, a booking), using `app.referenced_elsewhere` (migration 0060), which also
  lets an imported balance go with its family (the only exception to the append-only ledger).
- Standing orders do not transfer: imported families get a personal link to sign a new one on the business's own
  processor (`mandate_request` WhatsApp template, event `billing.mandate_requested`), and the screen shows who signed,
  who got a link and who has not.
- Verified: `packages/domain/imports` (policies 100%, services against a real database: encodings, xlsx, Sheets
  links, preview, corrections, saving, links, undo and its 24h window, drafts dropped, divers and team, the plan
  limit, and 200 families with 400 children saved in about 5 seconds and undone), the full unit and RLS suites,
  E2E `imports.spec.ts` (a families file with a bad row, a corrected column, saved, links list, undone; a club's
  divers saved and undone). Still open for the stage's done criterion: three real exports from Pit on staging.

## Starter kits per kind of business, SaaS stage 4 (2026-11-16)
- A new business gets its kit the moment it opens (`provisionSchool`, also for a school on its own database). The
  content lives in `@rswim/contracts` (`starter-kits.ts`), generic and never a real school's:
  - swim school: basic regulations from today, four common programs (kids groups with five levels, babies, adult
    beginners, private) and a sample price list left as a draft for the owner to set;
  - freediving club: four common programs (discover, a level-1 course, line training, pool) and its health, waiver
    and insurance forms as drafts to read, adapt and publish.
  Running it again adds nothing a school already has.
- A freediving club sets itself up on `/dive/setup` (owner and manager; the owner's and manager's homes show the
  first steps until they are done, and sign-up lands there): dive sites, programs and prices (edit, turn off, add),
  sessions on the calendar (one, or weekly for up to 26 weeks), and a personal invite link for an instructor or a
  manager. Before this a club could not add any of these in the app.
- Plan limits count a club's divers as the plan's customers and its open dive sites as its places (migration 0059),
  in the database trigger, the plan screen and the platform's list of schools.
- The demo marketplace's regulations template is the generic one ("תקנון בסיסי לבית ספר"), no longer Reut's.
- Verified: seed tests (the swim kit and its idempotence; a new club's kit, site, the one-site limit, a price, four
  weekly sessions, a past date refused, divers counted), RLS and domain suites, E2E `signup.spec.ts` (a new club
  through setup: site, price, three weekly sessions, the home's nudge) and `platform.spec.ts`.

## The subscription, SaaS stage 3 (2026-11-14)
- Sign-up ends on `/billing/card`: the owner saves the card the subscription is paid with after the 14-day trial, on
  the platform processor's card page (not charged now; the demo processor's page is `/billing/card/<setup>/sandbox`).
  It can wait: the trial banner and the plan screen keep offering it. The processor's verified callback
  (`/api/webhooks/platform-card`) lands the card only on the school whose owner opened that visit (migration 0058,
  `public.complete_card_setup`), and a school that owes money is charged again right away.
- Billing: the day after the trial the worker bills the rest of that month (prorated by days), then the whole month
  on the 1st. A declined charge is retried on the plan's schedule (`plans.retry_every_days`, `max_charge_attempts`:
  every 3 days, 4 attempts) inside the existing past-due and suspension flow. Each paid invoice gets a tax
  invoice-receipt from the platform's own invoicing account (Morning), made out to the school's billing details.
- The owner's own screen (`/admin/plan`, `/dive/plan` for a club): the card, another plan (takes effect now; a
  downgrade below what the school uses is refused), cancel (served to the end of the paid month or of the trial, then
  locked), keep, renew (bills the rest of the month), and the invoice details (name, tax id, email).
- Verified: policy tests (proration, retries, cancellation day), RLS tests (only the owner opens a card page and only
  for her school; nobody signed in completes one; owner-only changes), the seed flow (retry → new card → paid with
  document 10001; plan change → cancel → cancelled → renew → February prorated), the card vault's signature check,
  E2E `signup.spec.ts` (card saved on sign-up, plan change, cancel and keep; card skipped, declined, then saved) and
  `platform.spec.ts`.
- Not verified: the real Grow "token only" card page and token charge, and the Morning API document; both wait for
  Pit's sandbox accounts (the fakes stand in: `RSWIM_GROW_FAKE=1`, `RSWIM_INVOICING_FAKE=1`).

## Finding a school, store launch stage 4 (2026-11-13)
- Verified (tests, local Postgres + E2E): the school search by name, city and kind, signed out; an opted-out school
  is left out of the search but its link opens; a join request is seen and decided only by that school's owner and
  office (not its instructors or parents, not another school); accepting opens the family with its children, or
  joins the family already on file by phone, and gives the parent the app; declined requests create nothing; a
  person whose phone a school already has is offered that school and joins in one tap, and nobody else is.
  See docs/store/PLAN.md.
- Not verified: new-account SMS sign-in against real Supabase Auth (no Supabase project yet).

## Deleting your account, store launch stage 8 (2026-11-14)
- Verified (tests, local Postgres + E2E): a parent deletes their account from `/me/account`: the sign-in and every
  membership go, open join requests go, the family's file stays with the school; the only owner of a school is
  refused until another owner exists; nobody else's account is touched; anonymous callers are refused.
- Not verified: deletion against a real Supabase project's `auth.users`.

## Lodging, stage 1 (2026-11-20)
- Verified (tests, local Postgres + E2E): a business adds rooms of a kind with beds, guests and private or shared
  toilet and shower; whole rooms and dorm beds are booked and the database refuses the same nights twice; a dorm
  group splits bed by bed; check-in and check-out, the room then waits to be made up; the morning brief is sent once a
  day to the lodging number; the lead bot answers free rooms and prices; instructors see nothing. Same screens on
  `/admin/lodging` and `/dive/lodging`, demo data in both demo businesses.
- Not verified: the morning brief on real WhatsApp (messaging runs on the fake).

## AI level per business (2026-11-20)

- The owner picks how strong a model answers for the business on the connections screen (`/admin/connections`,
  `/dive/connections`): frugal, balanced (default) or smart. It decides the model of the bot (families, leads, divers)
  and of the owner's assistant; triage, morning notes and imports keep their own models.
- Stored in `agent_settings.ai_level` (migration 0076, owner only). `aiModelFor(feature, level)` in `@rswim/contracts`.
- The monthly allowance counts a balanced answer as half an action and a frugal one as a tenth (`aiActionTenths`,
  the same rule in SQL in `aiAllowance`); the meter rounds part actions up.
- Not verified: answers from the real models at each level (no `ANTHROPIC_API_KEY` in this environment; tests run on
  the fake and on injected models).

## WhatsApp W7: staff and owner (2026-11-20)

- An instructor asks for their day or for attendance on WhatsApp and gets the lessons and the link (swim and dive).
- The owner's free message from the approvals number is answered by her assistant, with "כן N" for what waits.
- Not verified: the assistant's answers on the real model, and real WhatsApp delivery (both on fakes in tests).

## WhatsApp W8: the weekly coach (2026-11-20)

- Sundays at 08:00 the owner's approvals number gets the week: last week, three priorities with replies, the next
  holiday against last year (`brain-weekly-coach`, `coach.ts`).
- Tracking last week's advice came with brain stage 8; the three-month forecast with brain stage 7.
- Not verified: real WhatsApp delivery (messaging runs on the fake).

## WhatsApp W9: one conversations screen (2026-11-20)

- `/admin/messages/chats` (and `/dive/chats`): every WhatsApp conversation by phone, the whole thread, a reply box,
  and "I'm taking over", which keeps every bot quiet for that number until it is given back (`chat_holds`).
- Bot performance for the last 30 days at the head of the screen.
- Not built: an automatic return to the bot after a quiet period, and search in the list.
- Not verified: real WhatsApp delivery (messaging runs on the fake).

## WhatsApp W10, first part: going live from the connection page (2026-11-20)

- `/admin/integrations/whatsapp` has three steps for a connected number: check the connection (Meta's view of the
  number, and our webhook subscribed for the business by the worker), send every message to Meta's review as a
  template and follow the decisions, and send a test message.
- A template we sent is used only after Meta approved it.
- Four default messages were reworded so none starts or ends with a variable (Meta refuses those); businesses that
  already have the old wording see them listed on the page.
- A freediving club's owner has the same page on `/dive/whatsapp`, from the club's connections screen.
- Not built: Embedded Signup.
- Not verified: every call to Meta. They are written from Meta's documentation and run against a fake here; the
  first real check needs Pit's verified business, a number and a token.

## Brain stage 7: looking ahead (2026-11-27)

- The owner's home and `/admin/brain/forecast` show the next three months as ranges (places, joining, leaving, charged,
  collected, absences), warnings with what to do, and holidays / summer / school year 2-6 weeks ahead against last year,
  with how each number was worked out (`forecast-policies.ts`, policy `forecast`).
- The weekly coach adds next month's ranges and warnings; the evening summary announces dates 6, 4 and 2 weeks before;
  the assistant has a `forecast` tool.
- Verified: pure rules at 100% branch coverage, the demo tenant in `packages/seed/test/brain-forecast.test.ts`, the
  screens in `apps/web/e2e/brain.spec.ts`.
- Not verified: how close the ranges come on a real school's history (demo data only).

## Brain stage 8: the weekly coach (2026-11-27)

- The Sunday note now opens with what went well and checks last week's advice (✅ / ↗️ / ⏳) against today's facts;
  each week's priorities are kept in `coach_weeks` (owner only).
- Each priority carries the actions that do it: the morning check's payment links go with old debts and its substitute
  searches with uncovered lessons, so one reply ("כן 7 8") does a whole priority. "כן" / "לא" take up to 10 numbers.
- `/admin/brain/coach` shows this week's note and the last 12 weeks with how their advice went.
- Rules only: no AI cost on any level.
- Verified: pure rules at 100% branch coverage, the demo tenant in `packages/seed/test/brain-staff.test.ts` (sent week
  kept, the check, several numbers in one reply, owner-only rows), RLS sweep.
- Not built: a coach for freediving clubs (they have no months in the brain's memory yet).
- Not verified: real WhatsApp delivery (messaging runs on the fake).

## Brain stage 8: the monthly report (2026-11-28)

- On the 1st at 08:30 the owner's approvals number gets the month that ended (`brain-monthly-report`, rules only, no AI
  cost): places against the month before and last year, joined/left, trials, absences, charged against collected,
  how the coach's advice went, what the brain did and what she decided, and next month's forecast. Same switch as the
  evening summary; once a month; nothing for an empty month.
- `/admin/brain/coach` shows last month's report above the weeks.
- Verified: pure rules at 100% branch coverage, the demo tenant in `packages/seed/test/brain-monthly.test.ts` (sent
  once, off, no number), the coach screen in `apps/web/e2e/brain.spec.ts`.
- Not built: a coach for freediving clubs. Not verified: real WhatsApp delivery (messaging runs on the fake).

## Personal contacts the bot never answers (2026-11-29)

- "Personal, don't answer" on a lead's or unknown number's conversation, and a list on
  `/admin/messages/chats/personal` (`/dive/chats/personal`) to add by phone or give a number back to the business.
- A personal number's messages are not stored, open no lead and wake no bot; marking it removes its open lead (not one
  that booked a trial or joined) and dismisses its waiting messages. A family, staff member or diver is never hidden.
- The GHL smart import adds its "not relevant" contacts (undo removes them); an earlier import adds them with one button.
- Verified: `packages/seed/test/personal-contacts.test.ts`, `ghl-smart-import.test.ts`, RLS sweep.
