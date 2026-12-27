# Payments through the business's own processor

Each business (a swim school, a dive club) connects **its own** payment processor (סליקה) in the app, and its
customers pay it in one tap: by credit card, by Bit, or by setting up a standing order (הוראת קבע). The money goes
through the business's processor into the business's account; the platform never holds card numbers.

## Who does what

| Who | Where | What |
| --- | --- | --- |
| Owner | `/admin/integrations/payments` (swim), `/dive/payments` (club; link on the owner's bridge) | Picks the processor, pastes its API keys, ticks which ways customers may pay, disconnects |
| Office | same screen (read only) | Sees whether a processor is connected; payment links it sends become payment pages |
| Family | `/parent/payments` | "Pay by card / Bit" for the balance, "set up a standing order" (or replace its card) |
| Diver | `/dive/me/pay/<booking>`, `/dive/me/pay/pass/<kind>` | Card or Bit for a booking or a pass |
| Anyone with a link | `/pay/<token>` (public) | The business's payment page from a WhatsApp link: card, Bit, standing order |

## How it works

1. **Connection** (`payment_connections`, one per business, owner-only RLS). The keys are sealed with the business's
   data key (`enc_credentials`, ADR-0005); signed-in users cannot select them, not even the owner. Only the business's
   system role opens them (`loadGateway`). Saving runs the processor's `testConnection`; a processor whose adapter is
   not live yet is saved as `failed` with `adapter_not_live`, and nothing is ever charged through it. A business that
   connected a processor never falls back to the worker-wide `RSWIM_GROW_FAKE` provider.
2. **Adapters** (`packages/integrations/src/gateways.ts`). `PaymentGateway` = the monthly billing's `PaymentProvider`
   (standing-order charges, links, refunds, mandate cancel) + `createCheckout` (hosted page for a card, Bit or a new
   standing order) + `readWebhook` (verify, then normalize the callback). `PAYMENT_GATEWAYS` lists Grow, Cardcom,
   SUMIT, Tranzila and PayPlus with the fields each asks for. Adding a processor = one adapter class + its spec entry.
3. **Checkouts** (`checkouts`): one amount and what it pays for (`household`, `mandate`, `dive_booking`, `dive_pass`,
   `lodging_stay`, or the owner's `test` payment in test mode),
   with a long random token that is the customer's only key. Tapping a method opens the processor's page
   (idempotency key `checkout:<id>:<method>`).
4. **Callback** `POST /api/webhooks/pay/<connectionId>/<key>` (sent as each checkout's notify address; nothing is
   pasted at the processor): the connection names the business and `<key>` must be its own (`webhookUrlKey`, an HMAC
   of the connection's sealed webhook secret, else 404); its own gateway verifies the callback; it is stored once by the processor's event id (`webhook_events`, provider `gateway:<connectionId>`)
   and applied at once in the business's scope. A family checkout records a provider payment (ledger, link, dunning,
   receipt as for any payment); a saved card becomes the family's standing order (an older one is cancelled) on the
   regulations' run day; a dive checkout confirms the booking or issues the pass, and a lodging checkout records the
   booking's payment (both through the module hook `onModulePaid`). A wrong amount is refused
   (`amount_mismatch`); a forged callback gets 401; a failed apply is forgotten so the processor's retry applies it.
   Every callback of a known connection lands in the owner's log (`payment_webhook_log`, shown on the payments
   screen): its outcome and the body redacted by `redactWebhookBody` (cards, tokens, keys, names, contacts masked),
   kept 30 days.
5. **Worker**: billing runs, dunning retries, refunds, mandate cancels and payment links resolve the business's own
   gateway (`tenantPaymentProvider`). A link becomes `RSWIM_PUBLIC_URL/pay/<token>`.

## Test mode (per business, in production too)

The owner ticks "trial mode" when connecting any processor. The connection (`payment_connections.test_mode`) then runs
the real adapter even before its `RSWIM_<X>_LIVE=1` switch, and: customers see no pay buttons (`paymentsOfferFor` is
null), no customer checkout opens, the worker charges nothing and opens no link through it (`loadTenantGateway`), and
only the owner's ₪1 test payment opens (purpose `test`, `openTestCheckout`). A paid test checkout settles nothing (no
payment, no ledger entry) and keeps the processor's payment id in `checkouts.ref`.

Where the ₪1 goes (`testModeOnSandbox`): Grow's sandbox when the platform has `GROW_SANDBOX_API_KEY` (or
`GROW_SANDBOX=1`), PayPlus's staging with `PAYPLUS_STAGING=1`; otherwise the processor itself, for real money. The
owner then presses "refund the ₪1" on the same screen (`refundTestPaymentAs`, owner only, once): Grow, Cardcom and
PayPlus refund through their API; SUMIT and Tranzila refund in their own systems, and the screen says so.

This is how a business's adapter is checked end to end before `RSWIM_<X>_LIVE=1`: connect in trial mode, pay ₪1 by
card (and by Bit where offered), watch the callback in the log, refund. Reconnecting without the box takes it out of
trial mode, and turning the live switch off again closes the processor to customers at once.

## Sandbox (local, CI, the live demo)

With `RSWIM_PAYMENTS_SANDBOX=1`, `RSWIM_GROW_FAKE=1` or `RSWIM_DEMO_MODE=1`, every processor runs as the demo
processor: its hosted page is our `/pay/<token>/sandbox` (a card form, a Bit request, or a card saved for a standing
order), whose approve/decline sends a callback signed with the business's webhook secret through the very same
intake. The seed connects R-SWIM (card, Bit, standing order) and the Eilat club (card, Bit) to "Grow" with invented
keys. Without sandbox mode the demo processor never runs.

## Cardcom (the first real adapter)

`packages/integrations/src/cardcom.ts`, written from Cardcom's API v11 and tested against recorded answers; details,
the test plan and what is still unverified are in `docs/payments/CARDCOM.md`. It serves a business that connects its
own Cardcom terminal (live only with `RSWIM_CARDCOM_LIVE=1`) and the platform's own terminal for the subscription
card and monthly charges (`PLATFORM_CARDCOM_*`).

## Grow (Meshulam)

`packages/integrations/src/grow-gateway.ts`, written from Grow's documentation (developers.grow.business) and tested
against answers in its documented shapes; details and the sandbox test plan are in `docs/payments/GROW.md`. A business
connects its own Grow (user id, card page code, and its Bit page code when Grow opened Bit); the platform's key from
Grow is `GROW_PLATFORM_API_KEY`. Live only with `RSWIM_GROW_LIVE=1` (`GROW_SANDBOX=1` points it at Grow's sandbox).

## SUMIT (OfficeGuy)

`packages/integrations/src/sumit.ts`, written from SUMIT's API as public integrations quote its schema and tested
against recorded answers; details and the test plan are in `docs/payments/SUMIT.md`. A business connects its company
number and API key; customers pay by card on SUMIT's hosted page, or save a card there for a standing order (no Bit
until checked). Refunds are made in SUMIT. Live only with `RSWIM_SUMIT_LIVE=1`.

## PayPlus

`packages/integrations/src/payplus.ts`, written from PayPlus's REST API v1.0 reference and tested against recorded
answers; details and the staging test plan are in `docs/payments/PAYPLUS.md`. A business connects both keys, its
payment page, terminal and cashier; customers pay by card or Bit on PayPlus's page, or save a card for a standing order
charged by token. Its callback is signed (`hash`). Live only with `RSWIM_PAYPLUS_LIVE=1` (`PAYPLUS_STAGING=1` for
PayPlus's staging).

## Tranzila

`packages/integrations/src/tranzila.ts`, written from Tranzila's documentation (API authentication, handshake, the
DirectNG hosted page, transactions and reports) and tested against recorded answers; details and the test plan are in
`docs/payments/TRANZILA.md`. A business connects its terminal name and API app key and secret; customers pay by card or
Bit on the DirectNG page (the sum bound by a handshake), or save a card for a standing order charged by token. Its
notify is not signed: we trust only what the reports API answers for that transaction. Refunds are made in Tranzila.
Live only with `RSWIM_TRANZILA_LIVE=1`.

## Going live with a real processor (needs Pit / the business)

- Which processor the business uses, and a **sandbox (test) account** at that processor.
- Write its adapter against the processor's documentation and test it in the sandbox: hosted page per method
  (card, Bit, recurring/token), callback verification, token charge, refund, cancel. Then flip `live: true`.
- `RSWIM_MASTER_KEY` in both web and worker; `RSWIM_PUBLIC_URL` in the worker (the links in WhatsApp).
- The owner enters the keys on the connection screen. Keys never go in chat or the repo.

Known gap: if a dive booking's hold lapsed and the seat was taken while the diver was on the processor's page, the
callback cannot confirm it; the processor retries and the office has to refund by hand.

## Receipts

The processor issues the receipt for every payment it takes; we don't issue a second one (the worker skips payments
with `source = 'provider'`). Payments the office records by hand (cash, transfer, cheque) get their receipt from the
business's own Morning account when it connected one on `/admin/integrations/receipts` (`/dive/receipts`). See
`docs/payments/MORNING.md`.

The app keeps a copy of the processor's document on the payment (`fiscal_documents`, `request.issuedBy =
'processor'`, `recordProcessorDocument`), shown on the family card to the office and on the family's payments screen,
so both sides find every payment's document in one place. It is the payment's only document: `issueReceipts` issues
none of ours once it is there. Where it comes from, per processor:

| Processor | How the copy arrives | What is kept |
| --- | --- | --- |
| Cardcom | `DocumentInfo` in `GetLpResult` and in a token charge's answer | number, link |
| Morning (payment form) | the document the notify names (`GET /documents/<id>`) | number, link |
| SUMIT | `DocumentID` on the payment (page and standing-order charge) | its id only, no link |
| Grow | Grow's invoice notice (`invoiceNotifyUrl`, sent to the same keyed callback address with `doc=invoice`), matched to the checkout's payment by Grow's transaction id | number, link |
| PayPlus | the worker asks `Invoice/GetDocuments` for the transaction after the payment, then again after 2 min, 30 min and 6 h | link (and a number if PayPlus gives one) |
| Tranzila, Invoice4U, Grow through Make | not yet: their documents stay in the processor's own dashboard | nothing |

A Grow standing-order charge made with a saved token (`createTransactionWithToken`) has no invoice notice, so those
charges have no copy yet either.
