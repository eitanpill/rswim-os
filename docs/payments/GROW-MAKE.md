# Grow through Make (`grow_make`)

For a business that processes with Grow but has no API codes (userId / pageCode): Grow gives those only through its
support, and may charge for API access. Grow's own app for Make signs in to the business's **existing** Grow account
with the business number, the phone on the account and an SMS code, so no new Grow account is opened and the
standing orders already at Grow are not touched.

## How it works

1. The owner imports our template (`apps/web/public/make/grow-aqua.blueprint.json`, downloadable from the guide on the
   payments screen) into her own Make account. It has three modules: a custom webhook, Grow's **Create Payment Link**,
   and a webhook response that answers `{ url, paymentLinkProcessId }`.
2. She connects Grow inside Make, turns the scenario on (immediately), and pastes the webhook address
   (`https://hook.<zone>.make.com/<id>`, checked by `MAKE_HOOK_URL`) as the connection's only field.
3. For each checkout `GrowMakeGateway.createCheckout` posts `{ title, sum, fullName, phone, email, reference, method,
   notifyUrl, successUrl }` to the hook and redirects the payer to the link Make answers. The notify address is our keyed
   callback with `?ref=<checkout id>`.
4. Grow calls that address straight (not through Make) when the link is paid. `readWebhook` takes the reference from
   the address (`NOTIFY_QUERY_HEADER`), requires `statusCode` 2, a transaction id, its token and a sum, and the intake
   checks the sum against the checkout.

## Limits

- Card only (and whatever Grow's page shows). No new standing order, no charge of a saved card, no change of a direct
  debit's sum: Grow's app for Make has none of these, and its "Make an API call" module failed on a real account
  (2026-12-23, "server undefined").
- Refunds are made in Grow (`refund` throws `refund_in_grow`; the test payment's refund becomes manual).
- Trust is weaker than the other Grow adapter: there is no `getPaymentProcessInfo` to ask without codes, so a paid
  callback is trusted by the secret key in its address, our checkout id and the sum. Grow does not sign it.
- One Make scenario per business. Make's free plan allows two active scenarios and 1,000 operations a month (each
  link is about three).

## Switches

`RSWIM_GROW_MAKE_LIVE=1` lets customers pay through it. Before that, the owner connects it in test mode and pays ₪1.

## Still to confirm on the first real test

The exact output keys of Create Payment Link (`data.url`, `data.paymentLinkProcessId`), whether `cField1` comes back in
`customFields`, whether one payment with `paymentsPaymentNum` 1 is accepted, the VAT type, and whether Bit shows.
When Grow sends the business its codes, move it to the `grow` adapter (saved cards and standing orders).
