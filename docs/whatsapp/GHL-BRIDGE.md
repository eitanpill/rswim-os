# WhatsApp through GHL (the GHL bridge)

A school whose WhatsApp number already lives in its GoHighLevel sub-account keeps it there. GHL is the bridge: people's
WhatsApp messages come to us, our bots (lead bot, parents' bot, divers' bot, the brain) answer, and the answer goes out
through GHL. We never talk to Meta for that school.

**Open to every business (2026-11-28, feature A1).** The owner connects the business's GHL sub-account on its GHL page
(`/admin/integrations/ghl`, `/dive/ghl`; component `components/ghl/connection.tsx`): location id + Private Integration
token. The worker checks it and surveys the sub-account (`GhlBridgeClient.survey()`: contacts, pipelines, tags, WhatsApp
conversations, missing permissions, kept in `ghl_connections.summary`). WhatsApp through GHL is a second step on the
WhatsApp page, for a number already connected to WhatsApp inside GHL officially: the owner turns it on
(`setGhlWhatsApp`, `ghl_connections.whatsapp`) after a passed check, and it starts in shadow mode. With it off the hook
answers "not connected", nothing is read from GHL's conversations and nothing is sent through GHL. The platform's
`ghl_bridge` option (2026-11-27) is retired; migration 0090 turned `whatsapp` on for the connections made before.

## The smart import (feature A2, 2026-11-29)

On the GHL page the owner asks for a reading of the sub-account. The worker (`crm-smart-import`) reads every contact
(`POST /contacts/search`), every opportunity (`GET /opportunities/pipelines`, `GET /opportunities/search`), and the newest
400 WhatsApp conversations (`GET /conversations/search?lastMessageType=TYPE_WHATSAPP`, `GET /conversations/{id}/messages`),
sorts each contact (`smart-policies.ts` in `@rswim/domain-crm`, then Claude for the rest when the owner allowed it) and
keeps a draft. The owner corrects the sort on `/admin/integrations/ghl/import/<id>` (`/dive/ghl/import/<id>`) and brings it
in: families or divers, leads with source `ghl`, links for families already on file. Nothing is written to GHL, and it can
be undone for 24 hours. Extra scope for the Private Integration: `opportunities.readonly`.

Changes made here reach the GHL contacts only when the owner turns on "updating GHL from here" on the connection card
(`ghl_connections.write_back`).

Contacts sorted "not relevant" (with a phone, not already on file) join the owner's personal contacts
(`personal_contacts`, `personal.ts` in `@rswim/domain-crm`): their WhatsApp messages are not stored, open no lead and get
no bot answer. An import brought in before that list existed adds them with one button on its "brought in" card.

## The ongoing sync and the WhatsApp catch-up (feature A4, 2026-12-22)

- The owner turns on "סנכרון שוטף מ-GHL" on the GHL page (only after a passed check). Every half hour the worker
  (`crm-ghl-sync`) reads the contacts GHL changed since its last run (`POST /contacts/search` sorted by `dateUpdated`,
  newest first; the sort field is written from GHL's docs and not yet exercised live) and the opportunities: new
  contacts become leads (source `ghl`), contacts on file are linked or updated, and a linked lead follows its pipeline
  stage when that stage moved in GHL. Turning it on starts from that moment; the past is the smart import's.
- For every business whose WhatsApp runs through GHL, the same run lists the newest WhatsApp conversations and reads
  each one whose last message came from the person since the last look, like a workflow call. A workflow with
  "Allow re-entry" off (Reut's, until 2026-12-20) or paused no longer loses messages; at worst they arrive within ten
  minutes. The first run after the release only notes the moment.
- Not yet: our lead stage written to GHL's pipeline (needs `write_back` and a stage map), and a sub-account created
  for a school automatically (needs the Agency Pro plan and still the owner's own Meta sign-up inside GHL; Pit chose
  the direct Meta button instead, 2026-12-22).

## Lead stages back to GHL (feature A4b, 2026-12-22)

The owner maps each lead stage (new, talking, trial booked, joined, lost) to a stage of one GHL pipeline, picked from
the pipelines the last check read (a check older than this feature has no stage ids: check again), on the GHL page
(card `ghl-stage-push`). The push turns on only with "update GHL from the system" (`write_back`) and the ongoing sync
on. Each sync run then moves the opportunity of every linked lead whose stage changed here since the previous run, to
the mapped stage (status `won` for joined when asked, `lost` for lost), at most 200 a run, idempotency key
`ghl-push:<lead>:<place>`. The place is written to `leads.ghl_stage`, so the next run sees no move in GHL and nothing
loops; a lead that moved because GHL moved is never pushed back, and a stage left unmapped never touches GHL. The run's
`pushed`, `pushFailed` and the first error sit in `sync_state`. Off by default for every business.

## How it works

```
person ──WhatsApp──▶ GHL sub-account ──workflow "Customer Replied" (WhatsApp)──▶ POST /api/webhooks/ghl/bridge/<id>/<secret>
                                                                                       │ (names the contact only)
                                                                                       ▼
                                            worker comms-ghl-bridge-pull ──GET conversation with the school's token──▶ GHL
                                                       │
                     inbox (intakeInbound, once by GHL message id) ──▶ bots ──▶ messages ──▶ dispatcher ──▶ GHL /conversations/messages
```

- **Connection** (`ghl_connections`, `@rswim/domain-comms` `ghl-bridge.ts`, page `/admin/integrations/whatsapp` and
  `/dive/whatsapp`, owner only): location id + Private Integration token, sealed with the org's data key. Saving also sets
  the school's GHL location for contacts and pipelines. The worker checks the token (`comms-ghl-bridge-check`,
  `GET /locations/{id}`).
- **Hook**: a GHL workflow webhook is not signed (GHL signs webhooks only for Marketplace apps), so the URL carries a
  per-connection secret and the body is never trusted: it only names the contact (`contact_id`). The worker reads the
  contact's phone and its latest messages from GHL's API with the school's token. A forged call can at most make us read
  our own data.
- **Reading** (`ghlPullPlan` in `policies.ts`): only WhatsApp, only after the connection was made (history is never
  answered), each GHL message id once. An answer in GHL that we did not send (by id or by text) is kept on the log
  (`messages.source_event_type = 'ghl.foreign'`, shown as "sent from GHL" in the conversation). Within 15 minutes of the
  person's message it is a *reply*: counted on the connection, and in live mode the conversation is held for a person
  (`chat_holds`), so nobody gets two answers. Answers younger than a minute are read again 70 seconds later.
- **Sending**: the dispatcher sends through GHL with the school's own token (`messagingFor` in the worker); a refusal is
  kept on the connection.
- **Shadow mode** (default for a new connection): every bot answer (`bot:` keys) is stored as `suggested`; the office
  sends or drops it on the conversations screen. Brain actions a bot takes from WhatsApp wait for the owner
  (`waitReason: 'shadow'`). Live mode needs a passed connection check; each switch resets the count of foreign replies.
- **Marketplace webhook** (`/api/webhooks/ghl`, unchanged path) now also accepts GHL's current `X-GHL-Signature`
  (Ed25519, published key in `GHL_ED25519_PUBLIC_KEY`); the retired RSA header is checked outside production only
  (`GHL_WEBHOOK_PUBLIC_KEY`, local runs and the E2E suite).

Fakes: `RSWIM_GHL_FAKE=1` reads an in-memory sub-account (`FakeGhlBridgeClient`); `RSWIM_MESSAGING_FAKE=1` keeps sending
fake. Tests: `packages/seed/test/ghl-bridge.test.ts`, `packages/integrations/test/ghl-bridge.test.ts`,
`packages/domain/comms/test/ghl-bridge-policies.test.ts`.

Not verified against a live sub-account yet: the exact `messageType` GHL gives WhatsApp (we match `/whatsapp/i`), the
messages response shape (both a bare list and `{ messages: { messages } }` are read), and the Version headers
(`2021-07-28` for locations/contacts, `2021-04-15` for conversations).

Scopes for the Private Integration: View Locations, View Contacts, Edit Contacts, View Opportunities, View Tags, View
Conversations, View Conversation Messages, Edit Conversation Messages. GHL recommends rotating the token every 90 days (7 days where both work):
re-enter it on the page, the hook URL stays.

## מעבר בטוח מהבוט הישן ב-GHL (רשימת צעדים לבעל/ת העסק)

המטרה: אף לקוח לא מקבל שתי תשובות, ואף הודעה לא נופלת בין הכיסאות.

**שלב 0: הכנה באפליקציה (לפני החיבור)**
1. בעל/ת העסק מחבר/ת את החשבון ב-GHL במסך "חיבור ל-GHL" ומחכה שהבדיקה תעבור.
2. מחירים, תוכניות ושעות פתוחות מעודכנים במערכת (הבוט עונה רק ממה שיש במערכת).
3. במסך הבוט: תשובות לשאלות הנפוצות שהבוט הישן עונה עליהן היום.
4. "הבוט עונה ללקוחות חדשים" דלוק (מדיניות הודעות).

**שלב 1: חיבור במצב צל (הבוט הישן עדיין דלוק)**
1. ב-GHL: Settings > Private Integrations > Create new integration, עם ההרשאות שבמסך החיבור. מעתיקים את הטוקן.
2. במערכת: וואטסאפ > וואטסאפ דרך GHL. מדביקים Location ID וטוקן, "שמירה ובדיקה". מחכים ל"מחובר לחשבון ב-GHL".
3. ב-GHL: וורקפלו חדש. טריגר Customer Replied, סינון Reply channel = WhatsApp. פעולה Webhook (POST) לכתובת שבמסך. Publish.
4. שולחים הודעת בדיקה מטלפון אחר. בתוך דקה היא מופיעה במסך השיחות, עם הצעת תשובה של הבוט שלנו (מסגרת מקווקוות).
5. זה תקין שבמצב צל המסך יראה "X תשובות נשלחו מתוך GHL": זה הבוט הישן שעדיין עונה.

**שלב 2: כמה ימים של השוואה (מומלץ 3 עד 7 ימים)**
1. פעם ביום עוברים על ההצעות: שולחים את הטובות, מוחקים את הלא טובות.
2. כל שאלה שהבוט שלנו לא ידע לענות: מוסיפים תשובה במסך הבוט.
3. ממשיכים רק כשרוב ההצעות טובות בלי תיקון.

**שלב 3: יום המעבר (בוקר של יום חול, לא שישי ולא ערב חג)**
1. כיבוי הבוט הישן ב-GHL, כל מה שעונה בוואטסאפ:
   - Conversation AI: Settings > Conversation AI (או AI Agents). מכבים את הבוט לערוץ WhatsApp, או מעבירים ל-Off.
   - Workflows: כל וורקפלו עם טריגר Customer Replied / Inbound Message / Contact Created שיש בו פעולת Send WhatsApp
     או AI reply: מעבירים ל-Draft. **לא נוגעים בוורקפלו החדש עם ה-Webhook אלינו.**
   - תגובות אוטומטיות (Auto reply, Missed call text back) בוואטסאפ: מכבים.
   - Workflow AI / AI Employee אם יש: מכבים לוואטסאפ.
2. מחכים 5 דקות. שולחים הודעת בדיקה. מוודאים שלא הגיעה שום תשובה מ-GHL בתוך 2 דקות.
3. במערכת לוחצים "להעביר לבוט שלנו" (המונה של תשובות מ-GHL מתאפס).
4. שולחים עוד הודעת בדיקה: הבוט שלנו עונה לבד.

**שלב 4: 48 השעות הראשונות**
1. המונה "תשובות שנשלחו מתוך GHL" צריך להישאר 0. אם הוא עולה, משהו בצעד 3.1 עדיין דלוק. בכל שיחה כזו הבוט שלנו
   עוצר לבד (השיחה עוברת לאדם), אז אין תשובה כפולה, אבל צריך למצוא ולכבות את מה שעונה.
2. כשמישהו מהצוות עונה ידנית ב-GHL, הבוט שלנו עוצר באותה שיחה. מחזירים לו אותה במסך השיחות ("החזרה לבוט").

**חזרה אחורה, בכל רגע**
"חזרה למצב צל" במערכת, ומדליקים בחזרה את הבוט הישן ב-GHL. שום דבר לא נמחק.

## Templates (2026-12-18)

GHL has no API that creates a WhatsApp template, so our setup pastes them in each school's sub-account (Settings >
WhatsApp > Templates), named `aqua_<key>_<locale>` with the text `ghlTemplateDraft` gives (the school's name written in,
every other value as the contact field `{{contact.aqua_<variable>}}`). The worker reads the sub-account's templates
(`GET /locations/{id}/templates?type=whatsapp`, scope `locations/templates.readonly`) after a passed check and every hour
(`comms-ghl-template-links`), ties each message to the one named for it (a message tied by hand keeps its own), creates
the contact fields (`locations/customFields.write`) and keeps what it found in `ghl_connections.template_links`; the
WhatsApp page lists the names still missing (only when GHL lists any templates at all).

**Sending (2026-12-19): through a workflow.** On Reut's live sub-account GHL's template list answered empty while four
templates were Active, and `POST /conversations/messages` with `templateId` = the name answered 422 "Template not
found". The public API cannot send a WhatsApp template. So outside the 24-hour window the sender writes the values on the
contact's `aqua_<variable>` fields and the template's name on `aqua_template` (`/contacts/upsert`), then
`DELETE /contacts/{id}/tags` and `POST /contacts/{id}/tags` with `aqua_send`. The setup builds one workflow per
sub-account:

1. Trigger: Contact Tag added, tag `aqua_send`.
2. If/Else on the contact field `aqua_template`: one branch per template name (`aqua_lesson_reminder_he`, ...), each with
   the action Send WhatsApp → that template (its variables already point at `{{contact.aqua_<variable>}}`).
3. After the branches: Remove contact tag `aqua_send`.

Inside the window (someone wrote in the last 24 hours) a message still goes as free text on `/conversations/messages`.
The message log keeps `ghl-workflow:<contactId>:...` as the provider id: delivery is GHL's (its conversation shows it).
Two template messages to the same contact within seconds could race on `aqua_template`; the dispatcher sends one
message per contact rarely enough that this is accepted for now.
