# Implementation plan

1. Initialize local Git and the Vite React TypeScript project. Pin the resolved npm tree.
2. Configure Tailwind, shadcn/ui primitives, lint, formatting, and unit and interaction testing.
3. Build routing, the responsive shell, and persisted configuration.
4. Derive dashboard views from the typed mock ledger. Build the charts, financial sections, and demo interactions.
5. Package install metadata and production offline assets. Exercise desktop, tablet, and mobile layouts in both themes.
6. Run lint, type checks, tests, and production build. Start the local development server.

Future modules use the shell and route placeholders until the next phase is approved.

## Phase 2 implementation

1. Establish a shared Redux ledger with transaction, category, subcategory, and account records keyed by stable IDs. Keep theme, sidebar, and month in workspace state.
2. Route financial changes through typed commands and validate the resulting dataset before committing it. Keep calculations pure and use the complete ledger index when resolving refunds and filters.
3. Add category and account workflows, then the reusable transaction form and transaction management. Add monthly analytics and connect the existing dashboard to the same data.
4. Store a versioned envelope through the repository adapter. Storage recovery, schema checks, and stale snapshot detection stay outside components. Reset restores the demo seed after confirmation.
5. Verify automated workflows, responsive themes, browser persistence, and production PWA behavior.

For a future backend, retain IDs, source and external references, date-only fields, and paise values in the API contract. Implement the same command constraints in the server, enforce database foreign keys and uniqueness, and make refund and transfer mutations atomic. Replace browser-snapshot loading and saves with RTK Query REST reads and invalidation. Keep reporting functions reusable for client previews and test parity with server calculations.

## Phase 3 implementation

- Events, allocations, vendor commitments, promises, rules, and import batches join the existing Redux dataset. They retain stable IDs. Actuals still come from the individual ledger entries. Allocation matching uses explicit allocation first, then subcategory, then parent category.
- Migration checks the v1 records, supplies the original event ID and new collections, validates the full v2 dataset, and saves through the existing stale-write guard. Invalid source data or failed writes retain the original browser snapshot.
- The `StatementExtractor` interface returns structured fixture rows. Review, categorization, duplicate detection, and batch commands consume that interface independently. A Phase 6 backend extractor can supply the same shape through an approved service.
- Rules use normalized text, matching debit or credit direction, and active compatible categories. Priority wins, followed by account scope, exact match, and stable rule ID. Refunds and potential transfers enter manual review. Users opt in to learning.
- Account- and institution-scoped statement identity or bank reference confirms a duplicate. Similar movements require review. A shared reference across matched opposite sides of an owned-account transfer confirms reconciliation. Similar opposite sides without a shared reference require explicit review.
- Confirmation and undo validate a prospective full snapshot and save it before updating Redux. Check import revision markers and external refund, vendor, and contribution relationships before undo. Preserve the batch record and rules.

## Phase 4 implementation

- **4A and 4B.** Add `planning` to the versioned dataset and preserve v1 and v2 ledger entries, account openings, references, and selected month. Persist the existing November demo budget and supported category caps for migrated data. New demo resets supply additional examples. Budget totals use refund posting dates and omit event transactions. Nested subcategory caps contribute only inside their parent cap.
- **4C.** Calculate due dates from a stable anchor. A date that exceeds a month’s length uses its final day. An occurrence key combines the item ID and original due date. Edits materialize past dates and anchor future generation. Skipping, rescheduling, matching an expense, and reopening after deletion preserve the occurrence’s identity.
- **4D.** Track savings as account-backed reservations and release records. Reserve available funds atomically with an optional asset-to-asset transfer. A matching transfer may be linked once. Ordinary withdrawals can leave an existing reservation underfunded. The goal page shows that deficit.
- **4E.** A loan owns a dedicated liability account with a dated opening balance. A disbursement moves principal to an asset account. EMI and prepayment principal move it back into the liability, while interest and fees post separately. A matched existing debit preserves its ID and source, and reversal restores the original expense. Editing a matched split starts with reversal. Linked refunds must be resolved first. The EMI formula uses a constant rate divided by 12. Monthly interest rounds half-up to a paise and the final installment settles rounding differences. The simulator applies a one-time prepayment on the next scheduled date, uses the entered fixed rate, and omits unentered lender penalties or rate changes.
- **4F.** Reports use ledger filters, dated balances, and pure calculations. Consolidated cash excludes internal asset transfers. Asset cash payments to credit cards appear as settlements. Income and spending reports recognize credit card purchases as expenses. Tracked net worth is recorded assets less liabilities, including card and loan debt. CSV exports include a UTF-8 BOM, escaped fields, and formula protection for text. Print uses the browser’s dialog.
- **4G.** Export the supported v3 dataset with application version and a timestamp. Accept supported v1 and v2 snapshot envelopes as well. Validate size, schemas, monetary precision, and relationships. Restore and reset save through the repository before the Redux commit and keep the existing data if the write fails. The saved month changes in the same commit. Appearance remains a device preference.
- **4H.** Run all tests and lint, TypeScript, formatting, build, and responsive checks. See the README for workflows and project status for results.

Phase 5 can define server-side schemas and transactional APIs, authenticated workspace isolation, and RTK Query endpoints after approval. Retain integer paise, date-only posting dates, and IDs. Add foreign keys, unique occurrence and import constraints, transaction group atomicity, optimistic concurrency, and server-side validation parity before migrating local demo data. Bank extraction and live statement synchronization remain separate future work.

## Phase 5A–5B implementation

- **5A.** Compose runs PostgreSQL 17 on loopback with a persistent development volume. Express provides liveness and database readiness. Prisma 7 configuration and native Argon2id were verified on Windows.
- **5B.** The SQL migration defines the relational schema and PostgreSQL-specific constraints. Prisma maps the tables and the adapter supplies the shared pool. Integration tests use a separately provisioned, guarded PostgreSQL service. Each future financial write acquires a workspace lock and verifies aggregate monetary bounds in the transaction. See [schema and write contract](DATABASE_SCHEMA.md).

## Phase 5C–5E implementation

- **5C.** Registration, Argon2id, PostgreSQL sessions, session management, login throttling, origin and CSRF validation, and workspace authorization. See [authentication](AUTHENTICATION.md).
- **5D.** Core ledger commands shared with the browser, versioned financial APIs, PostgreSQL pagination, dashboard summaries, and monthly reporting.
- **5E.** Events, contributions, demo statement import and undo, budgeting, recurring payments, savings, loans, reports, and settings. See the [REST API contract](API.md).

## Phase 5F–5G

- **5F.** Add RTK Query and an authenticated app shell with login, registration, session expiry, and protected routing. Connect financial features in sequence, invalidate ledger-derived reads after committed mutations, handle 412 conflicts, and keep authenticated API responses and cached sessions out of PWA storage. Verify isolation and desktop, tablet, and mobile behavior in both themes.
- **5G.** Add explicit browser dataset preview and one-time import, then add workspace JSON export and validated restore. Validate stable IDs, versions, ownership, totals, and cross-record references in a locked transaction. Record dataset fingerprints, retain a recoverable browser backup, and keep demo data isolated. Exercise repeat safety, rollback, and restore with real PostgreSQL.

See [full-stack architecture and verification](FULL_STACK.md) for routes, cache invalidation, and the migration and restore workflow.

## Phase 5H

Review authentication, CSRF, authorization, backup limits, and private-cache handling. Profile ledger projections and query plans against larger synthetic datasets. Expand accessibility checks, cover concurrency and failure recovery through the browser, and run a final regression and release-readiness pass. [Security review](SECURITY_REVIEW.md) · [Production readiness](PRODUCTION_READINESS.md)

## Phase 6A–6C

- **6A.** Use the compact workspace projection on the dashboard, accounts, transactions, monthly expenses, and settings. Retrieve scoped report data, paginate daily details, and aggregate account positions in PostgreSQL. Verify a 10,000-posting release baseline and characterize larger synthetic workloads and the 10 MiB backup limit. [Performance](PERFORMANCE.md) · [Recovery](RECOVERY.md)
- **6B.** Validate authorized binary uploads with bounded parser workers. Bind previews to the active session, workspace, account, and revision. Reuse the workspace lock, ledger commands, idempotency, and undo.
- **6C.** Parse generic CSV and XLSX, detect or manually map headers, normalize integer paise, reconcile balances, and review duplicates before posting. Exercise fictional fixtures through parsing, PostgreSQL, and the signed-in wizard. [Statement import](STATEMENT_IMPORT.md)

## Phase 6D–6F

- **6D.** Extract positioned PDF text in a bounded process and reuse the signed-in statement mapping, reconciling and posting workflow. Preserve source locations and provide a generic PDF profile.
- **6E.** Support user-supplied PDF passwords with private jobs, bounded retries, and no persistent password storage.
- **6F.** Run local English OCR on scanned pages. Flag uncertain fields, require source review and acknowledgment, and retain the existing financial tests and write path. [Statement import](STATEMENT_IMPORT.md)

## Phase 6F.1 and Phase 6G–6I

- **6F.1.** Reproduce browser and PostgreSQL verification failures with guarded local fixtures. Verify focus entry and return in the inline account editor, inspect browser bootstrap failures, and run the isolated database suites without competing browser load.
- **6G.** Normalize merchant identities, explain deterministic suggestions, preserve explicit selections, and learn an exact preference in the same transaction as a confirmed statement row.
- **6H.** Define the disabled optional provider gateway with category validation, consent, bounded batches, deadlines, and request counters. Exercise the contract with fictional data.
- **6I.** Verify all generic import formats, measure labeled extraction and categorization, and document compatibility and release gates. [Categorization](CATEGORIZATION.md) · [Statement import](STATEMENT_IMPORT.md)

### Proposed Phase 7

1. Approve the supported-format policy and deployment topology. Validate API and OCR load under explicit memory limits and decide how to coordinate drafts and rate limits across instances.
2. Provision a staging environment with separate runtime, migration, and recovery access. Verify HTTPS, same-origin routing, readiness alerts, restore drills, and rollback. Use fictional data through staging validation.
3. Verify real Safari and physical devices. Confirm sanitized bank layouts and test the recovery path above the 10 MiB in-app backup limit.
4. Approve rollout, monitoring thresholds, and recovery ownership before deploying. Any paid or external categorization provider requires a separate privacy and cost approval.
