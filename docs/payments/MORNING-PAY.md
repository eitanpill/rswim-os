# Morning (payments)

`packages/integrations/src/morning-gateway.ts`: customers pay on Morning's payment form through the clearing plugin
the business activated in Morning, and Morning issues the invoice-receipt. Receipts for cash and transfers stay on the
separate receipts connection (`docs/payments/MORNING.md`). Written from public integrations of Morning's API (read
2026-12-04); Morning's own reference was not reachable from here.

| What | Who | Where |
| --- | --- | --- |
| API key id + secret (My user → Developer tools → API Keys, Production tab) | The business | `/admin/integrations/payments` → Morning (sealed) |
| An active clearing plugin with the site approved for e-commerce (Morning error 2600 otherwise); its id only when there are several | The business | Morning |
| The switch | Pit, after a trial payment | `RSWIM_MORNING_PAY_LIVE=1` on web and worker (`MORNING_SANDBOX=1` for Morning's sandbox) |

| Ours | Morning |
| --- | --- |
| Connection check | an OAuth token for the key |
| Card / Bit checkout | `POST /payments/form` (type 320, amount VAT included, `custom` = our checkout id, `notifyUrl` with `?ref=<checkout id>`) |
| Callback | a form post naming `documentId`. **Not trusted**: we `GET /documents/<id>` with the business's key and take the sum from its payment rows; the reference comes from the document's `custom` or the notify address and must agree; one document settles one checkout |
| Refund | in Morning (cancelling the payment issues a credit invoice); the screen says so |
| Standing order | not offered yet |

Not verified yet: `vatType` 1 meaning "amount includes VAT" on the form, the field names `successUrl` / `failureUrl` /
`custom` / `client`, whether the document carries `custom`, and Bit's payment-row type (10 assumed).
