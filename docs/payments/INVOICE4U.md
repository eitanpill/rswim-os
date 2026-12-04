# Invoice4U (payments)

`packages/integrations/src/invoice4u.ts`, written from Invoice4U's docs (`https://invoice4u.gitbook.io/invoice4u-docs`,
read 2026-12-04) and tested against answers in the documented shapes. No test talks to Invoice4U.

| What | Who | Where |
| --- | --- | --- |
| API key (Settings → Business settings → API → "Generate") | The business | `/admin/integrations/payments` or `/dive/payments` → Invoice4U (sealed) |
| An active clearing terminal at Invoice4U (Cardcom, UPay or Meshulam behind it), Bit enabled on it for Bit | The business | Invoice4U |
| The switch | Pit, after a trial payment | `RSWIM_INVOICE4U_LIVE=1` on web and worker (`INVOICE4U_QA=1` sends calls to `apiqa.invoice4u.co.il`) |

| Ours | Invoice4U |
| --- | --- |
| Connection check | `ProcessApiRequestV2` for ₪1 that nobody is sent to; a page back = the key and terminal work |
| Card / Bit checkout | `ProcessApiRequestV2` with `OrderIdClientUsage` = our checkout id, `CallBackUrl`, `IsDocCreate`, `IsBitPayment` for Bit |
| Callback | form field `Data` (JSON). **Not trusted**: we read its `PaymentId` and ask `GetClearingLogByParams` with the business's key; result, sum and reference come from the log |
| Refund | `ProcessApiRequestV2` with `Refund: true`, `PaymentId`, `Sum`; success is `Info` ID 2 |
| Standing order: saving the card | `ProcessApiRequestV2` with `AddToken` (nothing owed now) or `AddTokenAndCharge` + `Sum`, `IsAutoCreateCustomer` (Invoice4U finds the family's customer by phone or opens one). Tokens must be allowed on the terminal (else error 309) |
| Standing order: the callback | **Not trusted**: `TokenCaptureOnly` / `TokenCaptureAndCharge` and `CustomerId` are claims; we ask `GetCustomerById` with the business's key and need `HasToken`; a charge with it is read from the clearing log as any payment. Mandate id `i4u:<CustomerId>` |
| Standing order: the monthly charge | `ProcessApiRequestV2` with `ChargeWithToken`, `CustomerId`, `Sum`; `TokenClearanceStatus` `success`/`failed` in `OpenInfo` (`ClearingRedirectUrl` `token-clearance-success`/`-failed`); Invoice4U issues the invoice-receipt itself. No idempotency key is documented, so a charge with no answer is `pending` and never resent |
| Cancelling | ours to record: Invoice4U has no call that deletes a card (one card per customer; a new card replaces it). Invoice4U's own standing orders (`IsStandingOrderClearance`, a fixed sum it runs alone) are not used: our billing decides each month's sum |

Not verified yet (the first trial payment settles them): whether the clearing endpoints take the key as
`Invoice4UUserApiKey` (used) or `token` (used for the log), the log's row shape (we accept `IsSuccess`/`Success`,
`Amount`/`Sum`), that `CallBackUrl` is called at all (a third-party guide polls instead), and the document
`IsDocCreate` makes without item lines.

Also open for the trial (standing orders): which `PaymentId` an `AddToken` callback carries (we ignore "0"), that
`GetCustomerById` answers `{ d: { ID, HasToken, CreditCardNumber } }` (the card's last digits come from there or the
callback's `CardSuffix`), and that a family who shares a phone with another customer lands on that customer (one card
per customer at Invoice4U).
