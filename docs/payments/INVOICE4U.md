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
| Standing order | not offered yet (Invoice4U has tokens and standing orders; not built) |

Not verified yet (the first trial payment settles them): whether the clearing endpoints take the key as
`Invoice4UUserApiKey` (used) or `token` (used for the log), the log's row shape (we accept `IsSuccess`/`Success`,
`Amount`/`Sum`), that `CallBackUrl` is called at all (a third-party guide polls instead), and the document
`IsDocCreate` makes without item lines.
