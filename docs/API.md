# MD FinTrack REST API

The generated OpenAPI specification includes the spreadsheet and PDF upload flows. The documentation endpoints are served in loopback development. [Swagger](http://127.0.0.1:5000/docs/) · [OpenAPI document](http://127.0.0.1:5000/api/v1/openapi.json)

## Endpoint inventory

Paths below use the `/api/v1` prefix. Braces indicate path parameters.

| Module                | Operations                                                                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Infrastructure        | `GET /health`, `GET /ready`, `GET /openapi.json`                                                                                                                                                                                                        |
| Authentication        | `GET /auth/csrf`, `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `POST /auth/logout`, `POST /auth/change-password`, `GET /auth/sessions`, `DELETE /auth/sessions/{id}`                                                                      |
| Workspace             | `GET /workspace`                                                                                                                                                                                                                                        |
| Accounts              | `GET`, `POST /accounts`, `GET`, `PATCH /accounts/{id}`, `GET /accounts/{id}/transactions`                                                                                                                                                               |
| Categories            | `GET`, `POST /categories`, `GET`, `PATCH /categories/{id}`, `POST /categories/{id}/subcategories`, `PATCH /categories/{id}/subcategories/{subId}`                                                                                                       |
| Ledger                | `GET`, `POST /transactions`, `GET`, `PATCH`, `DELETE /transactions/{id}`, `POST /transactions/{id}/duplicate`, `POST /transactions/bulk/delete`, `POST /transactions/bulk/category`, `POST /transfers`, `POST /refunds`, `POST /credit-card-repayments` |
| Dashboard and reports | `GET /dashboard`, `GET /reminders`, `GET /reports/monthly-expenses`, `GET /reports`, `GET /reports/export`                                                                                                                                              |
| Events                | `GET`, `POST /events`, `GET`, `PATCH /events/{id}`, `POST /events/{id}/allocations`, `PATCH /events/{id}/allocations/{allocationId}`, `POST /events/{id}/expenses`, `PATCH /events/{id}/transactions/{transactionId}`                                   |
| Vendors               | `GET`, `POST /events/{id}/vendors`, `PATCH /events/{id}/vendors/{vendorId}`, `POST /events/{id}/vendors/{vendorId}/payments`, `POST /events/{id}/vendors/{vendorId}/refunds`                                                                            |
| Contributions         | `GET`, `POST /events/{id}/contributions`, `PATCH /events/{id}/contributions/{contributionId}`, `POST /events/{id}/contributions/{contributionId}/receipts`                                                                                              |
| Statement import      | `GET /imports`, `GET /imports/{id}`, `POST /imports/review`, `POST /imports/extract`, `POST /imports/extract/{id}/review`, `DELETE /imports/extract/{id}`, `POST /imports/confirm`, `POST /imports/{id}/undo`                                           |
| Merchant rules        | `GET`, `POST /merchant-rules`, `PATCH`, `DELETE /merchant-rules/{id}`                                                                                                                                                                                   |
| Budgets               | `GET`, `POST /budgets`, `GET /budgets/history`, `DELETE /budgets/{month}`, `POST /budgets/{month}/allocations`, `PATCH`, `DELETE /budgets/{month}/allocations/{id}`, `POST /budgets/{month}/copy`                                                       |
| Recurring             | `GET`, `POST /recurring`, `PATCH /recurring/{id}`, `POST /recurring/{id}/occurrences/{scheduled}`                                                                                                                                                       |
| Savings               | `GET`, `POST /savings`, `PATCH /savings/{id}`, `GET`, `POST /savings/{id}/allocations`                                                                                                                                                                  |
| Loans                 | `GET`, `POST /loans`, `GET`, `PATCH /loans/{id}`, `POST /loans/{id}/payments`, `PATCH /loans/{id}/payments/{paymentId}`, `POST /loans/{id}/payments/{paymentId}/reverse`                                                                                |
| Settings              | `GET`, `PATCH /settings`                                                                                                                                                                                                                                |

## Request and accounting rules

Phase 5F–5G adds `GET /workspace/view`, `GET /reports/transactions.csv`, `POST /auth/reauthenticate`, `GET /workspace/data/backup`, and `POST /workspace/data/{preview,migrate,restore}`. Set `ledger=omit` on the workspace view to retrieve references without ledger rows. Transaction list results include server totals and related refund records. Savings goal creation accepts an optional initial reservation in integer paise.

Backup preview accepts the operation mode and JSON envelope, then returns a normalized fingerprint and workspace revision. Submit the same envelope and fingerprint with the preview's revision in `If-Match`. Migration checks the workspace's eligibility and records completed fingerprints. Restore requires a session authenticated within five minutes and writes all financial records atomically. The browser UI reauthenticates with the current password before confirming restore. [Full-stack walkthrough](FULL_STACK.md)

- Keep the session cookie and send the exact configured `Origin` and `X-CSRF-Token` on writes, including registration and login. Use the new token returned after registration, login or password change. Refresh an expired token with `GET /auth/csrf`.
- Financial JSON reads return `{ revision, data }` with a quoted workspace revision in `ETag`. Financial writes require that revision in `If-Match` and a unique 8–128 character `Idempotency-Key`. Retrying the same route, parameters, and validated input with the same key returns the recorded result with `Idempotency-Replayed: true`, even after the workspace advances. Changing the input while reusing the key returns HTTP 409. A new write with an old revision returns 412. Refresh before using a new key.
- The session determines the owner workspace. Send resource identifiers in the route or body supplied by its schema. Workspace-local identifiers may repeat in other workspaces. An out-of-scope resource lookup returns 404.
- Supply integer paise and ISO calendar dates such as `2026-11-27`. Report CSV uses INR with a currency label. Money comes from PostgreSQL postings and account openings. Refunds reduce expenses in their posting period. Transfers, funded goal transfers, and loan principal payments move positions. Only posted interest and fees count as loan expenses. Vendor commitments, contributions promised, recurring expectations, and reservations have their own planned or reserved amounts.
- The transaction list and account histories support database filtering and pagination. To retrieve expenses and refunds for a monthly report day, set `spending=true`, the day as both `from` and `to`, and the applicable `scope`. The dashboard and monthly summary use scoped posting windows and include older original expenses when attributing refunds. Each financial mutation uses the workspace lock and commits the records, financial revision, audit entry, and idempotency result together.
- The dashboard budget preview includes totals and allocation results. Use the budget and transaction endpoints for underlying posting rows. Settings reads preferences directly. Records written in batches still commit at one workspace revision.
- PostgreSQL statements in financial reads and writes have a 12-second cancellation limit. A canceled statement returns HTTP 503 with `QUERY_TIMEOUT`. Retry an uncertain write with its original idempotency key.
- `POST /imports/review` reviews synthetic fixtures. The binary upload endpoints review actual CSV and XLSX files. Both workflows reuse the shared confirmation and safe undo commands. [File workflow](STATEMENT_IMPORT.md)

## Saved PDFs

- `GET /imports/saved-pdf` returns the workspace's saved draft summary or null. `POST /imports/pdf` accepts the optional UUID query parameter `draftId` and an encoded `X-Statement-Name` header to save the original PDF. Uploads without a draft ID use session-bound extraction.
- `PATCH /imports/saved-pdf/{id}` accepts `version`, `requestId` and `progress`. It compares the draft version and supports replay of the latest successful request. A stale draft version returns 409. Saves keep the ledger revision intact.
- `POST /imports/saved-pdf/{id}/resume` returns the saved choices and starts a new session-bound PDF job. `GET /imports/saved-pdf/{id}/source` opens the authorized PDF. `DELETE /imports/saved-pdf/{id}` takes a draft version and deletes the saved file after confirmation in the app.
- Confirming a saved PDF requires the current `savedPdfVersion` and the ledger revision. The ledger write and draft deletion commit together. An idempotent replay returns the original receipt.

## Binary statement uploads

1. `POST /imports/extract` takes `format` (`csv` or `xlsx`), `accountId`, `institution`, `period` (`YYYY-MM`), and `type` (`bank` or `credit`) as query parameters. Send the file bytes using `Content-Type: application/octet-stream`. The request limit is 4 MiB. The 201 response includes `uploadId`, sheet details, representative cells, and suggested mappings. Cookies, exact origin, and CSRF are required.
2. `POST /imports/extract/{uploadId}/review` takes `{sheet, header, dateOrder, columns}` and accepts optional `corrections` within the standard 128 KiB JSON limit. Use a zero-based sheet and zero-based columns, with one-based source rows. A correction supplies `{row, date, description, amount, direction}` for a correctable unresolved row, with a date-only ISO string, a positive INR amount string, and `debit` or `credit`. The server validates the correction, preserves its source ID and eligible reference, and returns a new revision-bound `previewId`. The response includes normalized rows, unresolved candidates with raw mapped values and source locations, and PDF completeness information. PDF clients can send a compatible workspace-owned `destinationAccountId` and explicit `acknowledgeAccountMismatch`. Re-review reuses the extracted tables, reruns account-specific categories and duplicate checks, and binds the account and mismatch decision to the new preview. The server checks that same destination during confirmation. PDF readiness includes a provisional date range and reconciliation result for the default mapping. Review and extraction have no ledger side effects.
3. `POST /imports/confirm` takes `{previewId, acknowledgeIssues, rows}` for a file import and uses the existing `{spec, rows}` contract for synthetic fixtures. File review binds the account and validated date, amount, direction, and description. Confirmation requires the revision in `If-Match` and an idempotency key. It returns `posted`, `duplicates`, and `excluded` counts after commit. A stale review returns 412. A valid same-key replay still succeeds after the preview is gone.
4. `DELETE /imports/extract/{uploadId}` discards an in-memory draft. Drafts are private to the creating session and expire in 60 minutes. The browser can upload the same file again from memory and create a fresh preview when the original draft is unavailable. Safe undo remains `POST /imports/{id}/undo` for a confirmed batch.

Review rows include optional `suggestion` metadata with normalized merchant, source, reason, confidence, and conflicting rule targets. Confirmation rows may carry an explicit `rememberMerchant` choice. The command stores a valid exact workspace rule with the selected posting in the same transaction. Both fields leave the source key, original reference, posting date, and extracted amount available to the existing duplicate checks. [Categorization](CATEGORIZATION.md)

PDF uploads use the same confirmation, idempotency and undo endpoints after extraction.

1. `POST /imports/pdf` takes the same binary body and query parameters as the spreadsheet upload, without `format`. The 202 response gives a private job ID.
2. Poll `GET /imports/pdf/{id}` for `extracting` with stage and page progress, `password` with remaining attempts, `ready` with a shared `UploadPreview`, or `failed` with a safe explanation. Unknown, expired, and unauthorized jobs return 404.
3. `POST /imports/pdf/{id}/password` takes `{password}` and returns 202 when a retry starts. The body limit is 2 KiB. Each job permits three supplied passwords.
4. `DELETE /imports/pdf/{id}` terminates work and discards the job or draft. It returns 204. Saturation and rate limits return 429. A ready PDF may include optional `firstRow` and `lastRow` in the existing mapping request, with one-based preview row numbers after the header. [Statement import](STATEMENT_IMPORT.md)

## Manual local smoke test

Start the existing database and backend as described in [local development](LOCAL_DEVELOPMENT.md). The defaults below assume the configured loopback origin. The commands create a fictional test workspace only.

```powershell
$origin = 'http://127.0.0.1:5000'
$api = "$origin/api/v1"
$bootstrap = Invoke-RestMethod "$api/auth/csrf" -SessionVariable browser
$password = 'Fictional Finance Passphrase 9143'
$email = "manual-$([guid]::NewGuid())@example.test"
$auth = Invoke-RestMethod "$api/auth/register" -Method Post -WebSession $browser -ContentType 'application/json' -Headers @{
  Origin = $origin
  'X-CSRF-Token' = $bootstrap.csrfToken
} -Body (@{ name = 'Manual Demo'; email = $email; password = $password; confirmPassword = $password } | ConvertTo-Json)
$workspace = Invoke-RestMethod "$api/workspace" -WebSession $browser
$headers = @{
  Origin = $origin
  'X-CSRF-Token' = $auth.csrfToken
  'If-Match' = [string]$workspace.revision
  'Idempotency-Key' = [guid]::NewGuid().ToString()
}
$account = @{
  id = 'demo-bank'; name = 'Demo Bank'; type = 'bank'; institution = 'Fixture Bank'
  openingBalance = 100000; openingDate = '2026-11-01'; lastFour = ''
  color = '#a48bfc'; icon = 'bank'; notes = ''; archived = $false
} | ConvertTo-Json
$saved = Invoke-RestMethod "$api/accounts" -Method Post -WebSession $browser -ContentType 'application/json' -Headers $headers -Body $account
Invoke-RestMethod "$api/accounts" -WebSession $browser
Invoke-RestMethod "$api/dashboard?month=2026-11" -WebSession $browser
```

1. Repeat the account POST with the same headers and body. Expect the same receipt and a single account. Change the key alone and expect 412. For subsequent writes update the workspace revision and use a new key.
2. In the same cookie session, post a demo expense with `category-food-groceries` and a partial refund with its original transaction ID. Inspect the monthly reports and account history. Trying to delete the original before the refund is resolved returns 422.
3. Create an event, vendor and contribution. Post a vendor payment and contribution receipt. Compare event actuals with the regular monthly budget. Use the respective Swagger input schemas for budgets, recurring schedules, goal allocations and loan postings.
4. Post an import review with account `demo-bank`, type `bank`, institution `HDFC Bank`, period `2026-11`, and fixture `everyday`. Confirm selected rows with valid categories, review the import receipt, submit the same import with a fresh key to inspect duplicate handling, then undo using the batch ID.
5. Read a filtered report and download `/reports/export` with the same query. Update settings, then read them again. A second session registered with a different fictional email sees an empty ledger and its own settings.
6. Read `/auth/sessions` and post to `/auth/logout` with the active CSRF token. The same cookie jar now gets HTTP 401 from `/auth/me`. Refresh CSRF before testing login again.
