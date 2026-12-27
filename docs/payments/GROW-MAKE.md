# Grow through Make (`grow_make`)

For a business that processes with Grow but has no API codes (userId / pageCode): Grow gives those only through its
support, and may charge for API access. Grow's own app for Make signs in to the business's **existing** Grow account
with the business number, the phone on the account and an SMS code, so no new Grow account is opened and the
standing orders already at Grow are not touched.

## How it works

1. The owner imports our template (`apps/web/public/make/grow-aqua.blueprint.json`, downloadable from the guide on the
   payments screen) into her own Make account: a custom webhook and a router on the request's `action`, each arm a Grow
   module and a webhook response (a Grow error is answered by the arm's error handler as `{ status: "0", error }`):
   - `link` (also when `action` is missing, for the first template's callers): **Create Payment Link**, one payment,
     with `invoiceNotifyUrl` (our keyed callback with `?ref=&doc=invoice`: Grow's invoice is kept as the payment's document),
     the methods in `transactionTypes` (card `[1, 13, 14]` = card, Apple Pay, Google Pay; Bit `[6]`); answers
     `{ url, paymentLinkProcessId, paymentLinkProcessToken }`.
   - `verify`: **Get Payment Link Info** for `paymentLinkProcessId` + `paymentLinkProcessToken`; answers
     `{ status, error, data }` with Grow's `data` as JSON.
   - `approve`: **Approve Transaction**. `refund`: **Refund Transaction** (`transactionId`, `transactionToken`, `sum`).
   - `subscribe`: a standing-order link (`directDebit`, `months`). Not called yet: see Limits.
2. She connects Grow inside Make, turns the scenario on (immediately), and pastes the webhook address
   (`https://hook.<zone>.make.com/<id>`, checked by `MAKE_HOOK_URL`) as the connection's only field.
3. For each checkout `GrowMakeGateway.createCheckout` posts `{ action: link, title, sum, fullName, phone, email,
   reference, method, transactionTypes, notifyUrl, successUrl }` and redirects the payer to the link. The notify address
   is our keyed callback with `?ref=<checkout id>`.
4. Grow calls that address straight (not through Make) when the link is paid. `readWebhook` takes the reference from
   the address (`NOTIFY_QUERY_HEADER`) and the link and transaction from the callback, then asks Grow (`verify`) and
   settles only a transaction Grow reports as paid (`statusCode` 2) with the callback's sum and our checkout id in
   `cField1`. Make not answering is thrown, so the callback is retried. It then acknowledges it (`approve`, best effort);
   the method is Bit when `cField2` or the transaction type says so.
5. A refund (the owner's test payment from the connection screen) goes through `refund`; a Grow refusal leaves the
   test payment to be refunded by hand, with Grow's message.

## Limits

- No new standing order, no charge of a saved card, no change of a direct debit's sum. Grow's standing-order links
  (`subscribe`) need Grow to allow standing orders on the account: Pit's account answered 703 ("לקוח אינו מורשה
  להוראת קבע", 2026-12-25), so they are untested and not offered.
- Existing standing orders at Grow (opened elsewhere, e.g. through Arbox) cannot be read through Make: no module lists
  them, and their callbacks go to the notify address they were opened with. Upload Grow's list as a `mandates` import.
- One Make scenario per business. Make's free plan allows two active scenarios and 1,000 operations a month (a paid
  link is about seven: the link, the verify and the approve).

## Switches

`RSWIM_GROW_MAKE_LIVE=1` lets customers pay through it. Before that, the owner connects it in test mode and pays ₪1.

## Verified on a real account (2026-12-25)

Create Payment Link answers `data.url`, `data.paymentLinkProcessId` (a number) and `data.paymentLinkProcessToken`;
one payment (`paymentsPaymentNum` 1), empty page fields and `transactionType` `[6]` or `[1, 13, 14]` are accepted;
`cField1` and `cField2` come back in the callback's `customFields`. Get Payment Link Info needs the token. A paid ₪1 card
payment settled end to end. Still to see: Grow's verify answer for a paid link, a Bit payment, and the refund answer.
When Grow sends the business its codes, move it to the `grow` adapter (saved cards and standing orders).
