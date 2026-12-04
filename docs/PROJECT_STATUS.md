# Project status

## Hosted registration investigation

- The deployed Vercel API route returned HTTP 200 for health, readiness, and CSRF. A registration request with an empty body and a valid CSRF token returned HTTP 422. A valid registration was reported to return HTTP 500. Production migration status and runtime role permissions remain unverified.
- Local backend diagnostics now record recognized database error codes with the existing request ID while preserving the generic client response. All 41 backend unit tests and all 13 serial auth, security, and core PostgreSQL tests passed. Three cases hit their deadlines in the initial parallel integration run and passed in the serial rerun. Strict TypeScript, ESLint and Prettier for the changed files, and the backend build passed. The diagnostic change is pending deployment. [First account and registration errors](PRODUCTION_READINESS.md#first-account-and-registration-errors)

## Phase 6F.1 and Phase 6G–6I

- The WebKit inline account focus failure reproduced on the baseline. The editor now focuses the account field after the transaction panel is hidden and restores focus to the actual account setup trigger. The full WebKit rerun passed the pointer and Enter paths, all statement workflows, and the two-theme, six-width layout checks.
- The Firefox baseline and Phase 6I reruns passed, including the loan-detail route. The earlier error surfaced while the session or workspace was loading. It did not reproduce, so the underlying cause remains unconfirmed. The browser harness now includes recent failed API paths and status codes when a route assertion fails.
- The full isolated PostgreSQL baseline passed all 39 cases in one serial run. An isolated database snapshot showed zero lock waits and zero idle transactions. The harness closes fixture pools and the PDF cancellation path waits for worker termination. No API, query, or test deadline was increased in this phase. The prior runner timeout did not reproduce in this baseline.
- Categorization now uses explainable workspace rules, consistent manual history, an exact merchant catalog, and specific description rules. Review preserves explicit choices and requires confirmation for bulk replacements. Remembered exact preferences commit only with selected valid postings. The optional provider gateway stays disabled and has no live adapter. [Categorization](CATEGORIZATION.md)
- Runtime and migration configuration target local development PostgreSQL, and the test runtime and migration roles target the isolated local service. Prisma and both migration checks passed. The four dependency audits reported zero vulnerabilities. [Local development](LOCAL_DEVELOPMENT.md)
- The Phase 6I verification run passed 40 backend unit tests and all 39 isolated PostgreSQL integration tests. Full Chromium, Firefox, and WebKit acceptance runs passed. Chromium also passed automated WCAG 2.0 and 2.1 A and AA checks. The ₹500 financial regression matched across CSV, XLSX, text PDF, encrypted PDF and OCR PDF, with undo restoring the November totals. [Performance](PERFORMANCE.md#categorization-and-statement-review)
- The final serial frontend run passed all 63 tests, bringing the automated total to 142. The dashboard checks now flush the lazy transaction editor before assertions and use native change events for controlled filters. The financial assertions still cover validation, persistence, and the resulting account and dashboard totals.
- Strict TypeScript, ESLint, Prettier, and both production builds passed. The frontend build still emits the two upstream Zod annotation warnings. The Phase 6I approval checkpoint precedes staging and deployment. [Proposed Phase 7](IMPLEMENTATION_PLAN.md#proposed-phase-7)
- The local authenticated OCR probe completed all five pages in 19.3 seconds and sampled 757 MiB of combined API and worker memory. The compiled 20-page worker sweep finished in 23.5 seconds. Production memory limits, representative bank layouts, and real Safari and physical-device tests remain release gates. [PDF measurements](PERFORMANCE.md#phase-6i-local-api-and-worker-sample)

## Phase 6D–6F

- Signed-in workspaces can import generic INR PDF tables, supply a password for encrypted statements, and use local English OCR for scanned pages. The wizard shows source page and line, supports mapping and transaction ranges, and requires acknowledgment of OCR and omitted pages. Demo mode continues to use fictional fixtures.
- Encrypted jobs are private to the originating workspace and session. A child process handles parsing and OCR, with a bounded deadline, cancellation, memory controls, and pinned local OCR assets. Confirmed imports and safe undo use the existing paise ledger, revision check, idempotency and audit path. No database migration was required.
- Preflight preserved the 115-test Phase 6C baseline. PostgreSQL verified a ₹500 regular expense across text PDF, encrypted PDF, scanned PDF, CSV and XLSX. Expenses moved from ₹50,500 to ₹51,000, surplus from ₹34,500 to ₹34,000, and remaining regular budget from ₹6,500 to ₹6,000. Undo restored the original totals after each import.
- Both migration checks report up to date. All full and runtime dependency audits report zero vulnerabilities. The compiled Windows worker read a 20-page scan in 35–42 seconds across two runs. Generic synthetic fixtures passed. Real bank template compatibility and a 512 MiB deployment require further checks. [Import guide](STATEMENT_IMPORT.md) · [Measurements](PERFORMANCE.md#pdf-extraction) · [Release gates](PRODUCTION_READINESS.md)
- Chromium passed the full signed-in browser suite and automated WCAG A and AA checks. The independent PDF workflows passed in Firefox and WebKit at 320px. Firefox also passed all statement workflows in the broad suite, which later stopped when the loan-detail layout displayed a connection error. The broad WebKit run stopped at the inline account name focus assertion before the PDF workflow. [Browser commands](LOCAL_DEVELOPMENT.md)
- Verification passed 62 frontend tests and 28 backend unit tests. All 39 PostgreSQL integration cases passed across the full run and a focused retry of the encrypted-job case after a test-runner timeout. Tests verified a repeated PDF and equivalent CSV and XLSX references are confirmed duplicates. ESLint, strict TypeScript, Prettier, and both production builds passed. Phase 6F closes at the approval checkpoint. [Implementation plan](IMPLEMENTATION_PLAN.md#phase-6d6f)

## Transaction account setup

- Empty signed-in workspaces now offer account creation in the transaction dialog. The draft stays open, the opening date defaults to its chosen posting date, and the new account is selected after the ledger confirms the save. A transfer with one account offers the same setup for its second account. Refunds explain when an original expense is needed.
- When an account is required, the account field offers **Add account** and the primary action changes to **Add account to continue**. Either action opens setup. The primary action returns to **Add transaction** after the required accounts are available, and missing refund details get form validation messages. The production build and Chromium preview suite verified both setup actions, draft preservation, and posting all four transaction types.
- The isolated Chromium case verified first-account onboarding at 320 px, draft and keyboard focus preservation, and successful expense, income, transfer, and linked refund postings. The full Vite browser suite, all 62 frontend tests, and the production build passed. [Signed-in walkthrough](FULL_STACK.md#manual-walkthrough)

## Development server regression fix

- The reported Add Transaction crash referenced an outdated Vite React DOM bundle. The development server now pre-bundles the renderer and form dependencies together, resolves one copy of React and React DOM, and revalidates development modules. A route error screen can reload the current page after a failed module load.
- Chromium passed the cold Vite browser suite, including Add Transaction from Dashboard, All Transactions, and Monthly Expenses, in-tab navigation in demo and signed-in workspaces, and the 18-route layout check in both themes. The live local server also opened Add Transaction and recovered an interrupted route load. [Local development](LOCAL_DEVELOPMENT.md)
- The production frontend build and Chromium preview suite also passed. Both browser modes completed CSV and XLSX import workflows, ledger changes, backup restore, and the isolated API reconnection check. All 62 frontend tests passed. ESLint, strict TypeScript, and formatting checks passed for the affected packages.

## Phase 6A–6C progress

- Phase 6A replaced full-ledger startup reads on dashboard, accounts, monthly expenses, transactions, and settings. The four-size local benchmark lowered monthly reporting p50 at 100,000 postings from 11,205 to 1,803 ms. The focused round trip matched 10,000 original, migrated, and restored posting records from a 3,679,558-byte JSON file. Larger synthetic workspaces use the documented PostgreSQL recovery path. [Performance](PERFORMANCE.md) · [Recovery](RECOVERY.md)
- Phase 6B implemented the private upload registry, worker bounds, and session- and revision-bound drafts. It uses the existing ledger lock and import receipts. The parser and compiled worker recognize CSV and XLSX contents in memory. The existing single-origin configuration remains in use.
- Phase 6C added real statement mapping, normalization, reconciliation, and review alongside the synthetic workflow. Chromium confirmed CSV posting and undo after merchant rule creation and a preview refresh. It also verified XLSX sheet selection, manual mapping, cached formula rejection, and draft discard. [Statement import](STATEMENT_IMPORT.md)
- Frontend and backend strict TypeScript, ESLint, Prettier, and production builds passed. Full and runtime-only dependency audits reported zero findings. Compiled liveness, readiness, Swagger, and the 100-operation OpenAPI document returned HTTP 200. Signed-out projection returned HTTP 401. Both PostgreSQL databases are healthy and migration status is current. The ignored local backend environment uses the exact Vite origin `http://127.0.0.1:5173`.
- All 115 automated tests passed, including 62 frontend tests, 17 backend unit tests, and 36 isolated PostgreSQL integration tests. New tests cover bounded parsing, dated balance anchors, repeat and overlapping statements, stale and cross-session reviews, atomic confirmation, replay, undo, and old-expense refund attribution in scoped reports.
- Chromium 158, Firefox 159, and WebKit 27.2 passed the browser acceptance suite, including both real file workflows, 320 px CSV mapping, and 18 routes at six widths in both themes. Chromium also passed PWA installability and the automated accessibility checks. Safari on Apple hardware and physical-device coverage remain pending.
- Phase 6A–6C is complete at the approval checkpoint. The 10 MiB workspace JSON restore limit, in-process draft lifetime, remaining full-projection routes, and bank-specific fixture requirements are documented. [Implementation plan](IMPLEMENTATION_PLAN.md#phase-6a6c) · [Production readiness](PRODUCTION_READINESS.md)

## Phase 5 progress

- Phase 5H verified the original 96 tests before changes. The frontend test toolchain now uses Vitest 4.1.12, and both full and runtime dependency audits are clean. The production migration configuration requires distinct runtime and migration roles.
- Phase 5H batches replacements within the workspace lock, avoids sending posting rows with the dashboard budget preview, and reads settings directly. The 10,000-posting migration that previously timed out completed after batching. The archive recovery drill restored a complete test schema and synthetic ledger into two disposable databases. [Security review](SECURITY_REVIEW.md) · [Recovery](RECOVERY.md)
- Phase 5H passed 62 frontend tests, seven backend unit tests, and 32 PostgreSQL integration tests. The compiled backend exited gracefully and restarted. PostgreSQL readiness returned 200, 503 during downtime, and 200 after restart. The test session, posting, and workspace revision persisted.
- The performance sweep measured 1,000 through 100,000 postings. At 100,000 postings, the full projection was 36.9 MB and monthly reporting took 11.2 seconds locally. Backups at 50,000 and 100,000 postings exceeded the browser restore limit. [Performance results](PERFORMANCE.md)
- Chromium 158, Firefox 159, and WebKit 27.2 passed the full browser suite. Each checked 18 routes and two dialogs in both themes at 320, 375, 768, 1024, 1440, and 1920 pixels. Cross-tab sign-out, session expiry, offline isolation, and reconnection passed. Chromium also passed installability and axe-core WCAG 2.0 and 2.1 A and AA rules for these screens and dialogs. Safari on Apple hardware and physical-device testing remain pending.
- Both packages passed ESLint, strict TypeScript, Prettier, and production builds. Development and test migration status checks passed, and the production configuration rejected a shared runtime and migration role. Two existing Zod build warnings remain.
- Phase 5H closed at its approval checkpoint. Production rollout remains gated by the documented workload and operating limits. [Production checklist](PRODUCTION_READINESS.md) · [Phase 6A–6C](IMPLEMENTATION_PLAN.md#phase-6a6c)

- Phase 5F connects the signed-in app through the same-origin API and keeps the existing browser repository under explicit demo routes. Chromium verified registration, an empty workspace, persistence across sessions, stale edit rejection, and replay after a lost response.
- Phase 5G adds signed-in workspace export, browser migration, and password-confirmed restore. The guarded PostgreSQL suite covered complete and intentionally empty imports, replay, stale fingerprints, recent authentication, and invalid ownership metadata. Chromium verified migration of the November benchmark and preservation of the browser copy. See [full-stack verification](FULL_STACK.md).
- Chromium checked 16 routes and the migration and restore dialogs at 320, 375, 768, 1024, 1440, and 1920 pixels in both themes. The mobile drawer supported keyboard activation, Escape dismissal, and focus restoration. The monthly report charts stay within the viewport during resize.
- The full Chromium suite passed against the production preview and isolated PostgreSQL. It covered transfers, partial refunds, vendor advances, contribution receipts, recurring payments, savings reservations, loan disbursement and reversal, and synthetic import and undo. It also verified protected history after sign-out, idle expiry, PWA installability, static-only cache storage, offline demo navigation, and reconnection after a deliberate API shutdown without a local fallback.
- Backend verification passed all six unit tests and 28 PostgreSQL integration tests. The suite exercised rollback after a PostgreSQL constraint rejected a replacement and confirmed preservation of archived statement metadata. Both migration statuses and Prisma validation passed. Compiled health, readiness, and Swagger returned 200. Signed-out projection and backup returned 401.
- Frontend verification passed all 62 tests, including seven safe-return-route checks. Both packages passed ESLint, strict TypeScript, Prettier, and production builds. Runtime audits for both packages and the full backend audit reported zero vulnerabilities. The frontend audit retains three test-tooling findings, and the frontend build retains two Zod annotation warnings.
- Development PostgreSQL reconnected after restart with the same empty ledger. A committed synthetic posting and its active session survived a separate restart of the isolated test container. Both original named volumes remain in use.
- Phases 5F and 5G are complete. [Phase 5H](IMPLEMENTATION_PLAN.md#phase-5h)
- 5E complete. Authenticated APIs cover events, allocations, vendors and contributions, synthetic statement review and safe undo, merchant rules, budgeting, recurring occurrences, savings reservations, loan postings and reversals, 11 reports with CSV, and settings. PostgreSQL tests verified duplicate prevention, concurrent reservations, and rollback of a posting and an audit record after a subsequent database violation. Loan matching and reversal preserve imported IDs and source references and advance the edit revision used by safe undo.
- The API reproduces the November benchmark of ₹85,000 income, ₹50,500 expenses, ₹34,500 surplus, and ₹6,500 remaining in the regular budget. A ₹500 regular expense moves expenses to ₹51,000, surplus to ₹34,000 and remaining budget to ₹6,000. Refunds, transfers, reservations, loan principal, interest, and event contributions have separate accounting checks.
- The compiled API returned HTTP 200 from liveness, database readiness, Swagger, OpenAPI, and CSRF bootstrap. Unauthenticated workspace access returned 401. Liveness stayed at 200 and readiness returned 503 with a deliberately unreachable database. PostgreSQL verified session enforcement for all 84 private operations in the 89-operation OpenAPI document.
- Phase 5E verification passed all 85 tests: 55 frontend tests across 18 suites, 6 backend unit tests, and 24 PostgreSQL integration tests. Both packages passed ESLint, strict TypeScript, Prettier, and production builds. The full backend and both production dependency audits reported no findings. The frontend audit retains three test-tooling findings after pinning cross-spawn 7.1.0. The frontend production build still emits two existing Zod comment-annotation warnings. See [local development](LOCAL_DEVELOPMENT.md).
- Both PostgreSQL 17.12 services use their original named volumes. At the Phase 5E checkpoint, the original migration matched the recorded checksum in both databases, with 29 application tables, 75 valid indexes, and six triggers. All four role connections passed. Git ignores the actual environment files.

- 5C complete. All four database URLs authenticated as the expected existing roles. Both migrations were up to date, both containers were healthy, and baseline liveness and readiness returned HTTP 200. Authentication uses Argon2id, hashed PostgreSQL session tokens, browser-bound CSRF, origin validation, throttling, and scoped session management. Six backend unit tests and 13 PostgreSQL integration tests passed before proceeding to 5D.
- 5D complete. Accounts, categories, ledger entries, transfers, refunds, dashboard, and monthly expense APIs use workspace authentication and shared financial rules. PostgreSQL pages the transaction and account history lists. Workspace revision, idempotency, and refund concurrency passed the independent strict TypeScript and 16-test PostgreSQL verification.

- 5A complete. Express health, database readiness, and local Swagger returned HTTP 200. PostgreSQL 17 retained a committed probe row across a Compose restart. Prisma 7 configuration validation, Argon2id native hash and verification on Windows, four backend tests, lint, strict TypeScript, and the backend build passed.
- 5B complete. Development and isolated test run PostgreSQL 17.12. Migration `20261127000100_financial_foundation` is up to date and its recorded checksum matches the SQL file in both databases. Each database has 29 application tables, 75 valid indexes, and six application triggers. PostgreSQL catalogs and generated Client reads verified all five adjusted compound relationships.
- December 1, 2026 verification passed 6 backend unit tests, 9 real PostgreSQL integration tests, and 55 frontend tests across 18 suites. ESLint, strict TypeScript, Prettier, and both builds passed. The compiled service returned health, readiness, Swagger, and OpenAPI HTTP 200 with the development database available. With an unreachable database configured, health remained HTTP 200 and readiness returned HTTP 503.
- Prisma CLI, Client, and PostgreSQL adapter remained on 7.10.1. Backend audits reported zero vulnerabilities after the Effect and cross-spawn overrides. The frontend production dependency audit reported zero vulnerabilities. The frontend development tooling findings are recorded in [local development](LOCAL_DEVELOPMENT.md). The two existing frontend Zod bundler warnings remain.

## Phase 5H files

- Root and configuration changes cover `.gitignore`, `AGENTS.md`, `README.md`, `backend/.env.example`, `backend/prisma.config.ts`, and both packages' manifests and lockfiles.
- Backend source changes cover `app.ts`, `server.ts`, `config/env.ts`, `finance/{advanced,core,rows,service}.ts`, `http/errors.ts`, and `repositories/workspaces.ts` under `backend/src`.
- Frontend changes cover `app/finance-api.ts`, `features/dashboard/charts.tsx`, `features/monthly-expenses/monthly-expenses-page.tsx`, `layouts/app-shell.tsx`, and `styles/finance.css` under `frontend/src`.
- Added `backend/scripts/recovery-drill.mjs` and `backend/tests/{integration/security.test.ts,performance/workspace.ts,reliability/restart.ts}`. Updated `backend/tests/{browser/acceptance.ts,integration/advanced.test.ts,integration/core.test.ts,integration/workspace-data.test.ts,support/api.ts,unit/app.test.ts}`.
- Added [security review](SECURITY_REVIEW.md), [performance results](PERFORMANCE.md), [recovery procedure](RECOVERY.md), and [production checklist](PRODUCTION_READINESS.md). Updated the API, database schema, full-stack, implementation plan, local development, and project status guides.

## Phase 4 progress

- 4A complete. The unchanged Phase 3 baseline passed all 35 tests with one worker, and its production build passed. The v3 migration, planning references, budget calculations, calendar anchors, liability positions, and amortization passed strict TypeScript and 16 focused tests.
- 4B complete. The budget UI and calculation tests passed for the monthly plan, allocation editing and copying, and ledger-backed actuals. The focused dashboard regressions passed after simplifying the timed input interactions.
- 4C complete. Recurring schedules, calendar, history, rescheduling, skips, and posting or matching a single ledger expense are connected. The occurrence-link and dashboard regressions passed.
- 4D complete. Goal editing, reservations, funded transfers, release history, and the calculator are connected. Focused tests verified balance-neutral reservations and income- and expense-neutral transfers.
- 4E complete. Dedicated loan liabilities, linked payment movements, reversal, amortization, and prepayment simulation are connected. The focused tests passed for the ₹20,000 EMI split, disbursement, prepayment, and cash-neutral matching.
- 4F complete. Eleven report views support reporting presets, shared filters, insights, CSV, and browser print. Focused tests passed for baseline values, row filtering, cash and loan movements, and spreadsheet-safe CSV.
- 4G complete. Settings, in-app reminders, PWA information, JSON backup, and the shared demo reset are connected. Focused tests passed for legacy restore, invalid snapshots, and failed writes during restore and EMI posting.
- 4H complete. Vitest passed 55 tests across 18 suites. ESLint, strict TypeScript, Prettier, and the production PWA build passed. The two-worker cap remains unchanged. The test timeout is 15 seconds to accommodate slower UI suites under load.
- Production Chrome checked 12 routes at 375, 768, 1024, 1440, and 1920px in both themes. It found no horizontal page overflow. Keyboard dialog focus, a recurring payment, a savings reservation, an EMI split and reversal, CSV and JSON downloads, report printing, preferences, backup restore and rejection, v2 migration, PWA installability, and offline navigation passed.

## Phase 3 progress

- 3A complete. Strict TypeScript and 12 focused finance tests passed. The v1 migration preserves existing ledger relationships, opening balances, and empty ledgers. The baseline November totals are unchanged.
- 3B complete. Events has listing filters, dedicated workspaces, category allocations, and event expenses using the existing transaction tools. Strict TypeScript and eight focused event and transaction tests passed.
- 3C complete. Vendor advances, vendor refunds, contribution promises, and linked receipts use the shared ledger. Strict TypeScript and seven focused event tests passed.
- 3D complete. The demo extractor, merchant rules, duplicate review, and responsive wizard review passed strict TypeScript and three focused tests.
- 3E complete. Import confirmation and undo write the ledger and history together. Storage failure leaves the live ledger unchanged. Dashboard and statement suites passed 10 focused tests. The five import-command tests also passed after refining owned-account reconciliation.
- 3F complete. All 35 tests passed across 10 suites, including the 17 Phase 2 tests. ESLint, strict TypeScript, Prettier, and the production PWA build passed.
- Chrome verified eight routes at 375, 768, 1024, 1440, and 1920px in both themes. It also verified a v1 migration, metadata-only file selection, draft navigation protection, import and undo after refresh, event tab and dialog focus, sidebar active states, PWA installability, and offline event and import routes.

## Phase 2 progress

- 2A complete. The shared financial reducer, typed demo seed, integer-paise calculations, relationship validation, and versioned browser repository passed TypeScript and the six financial foundation tests.
- 2B complete. Categories and accounts are available with subcategories, archive and restore, account details, and ledger-derived balances. TypeScript and all eight focused financial and management tests passed. Transaction deep links are exercised in 2C.
- 2C complete. Transactions has the shared form, filters, mobile cards, desktop table, details, and bulk actions. TypeScript and four transaction workflow tests passed, including the Account transfer entry point and guarded refund deletion.
- 2D complete. Monthly Expenses includes period and scope controls, ledger summaries, six visualizations, comparisons, daily details, and category drill-down. TypeScript and the report integration test passed.
- 2E complete. The dashboard uses the shared ledger and transaction form. The extra month selector was removed, and the sidebar scrollbar uses theme tokens. TypeScript and eight focused dashboard and finance tests passed, including the ₹500 acceptance scenario, account balance, budget, and refresh behavior.
- 2F complete. All 17 tests, ESLint, strict TypeScript, Prettier, and the production PWA build passed. The build emits two Zod comment annotation warnings already present in Phase 1.
- Production Chrome verification covered the dashboard and all four management routes at 375, 768, 1024, 1440, and 1920px in both themes. The mobile filter drawer, keyboard focus trapping and restoration, sidebar collapse, persistence after refresh, offline monthly reporting, and PWA installability passed.

## Phase 1

The frontend contains the shell, dashboard, financial selectors, simulated quick actions, future module routes, persistent preferences, and progressive web app assets. The dashboard uses a synthetic multi-month ledger with refunds, transfers, income, and event expenses.

Phase 1 originally used session-only additions and fixed demonstration account snapshots. Phase 2 replaces them with persistent financial state and ledger-derived positions.

The dashboard reference image was not supplied. The design follows the written requirements. Phase 2 preserves this dashboard design.

## Phase 1 verification

- ESLint, strict TypeScript, Prettier, the production build, and all six tests passed.
- Chromium rendered the production dashboard at 320, 390, 430, 768, 1024, 1200, 1440, and 1920 pixels without horizontal page overflow. Both themes were visually reviewed.
- Chromium reported no installability errors. The test opened the mobile drawer, navigated to a module, checked Escape and search focus, verified preference persistence, and reopened the dashboard and transaction form offline.
- Verification used browser viewport emulation. Installation on physical phones and Safari testing remain unverified.

## Phase 2 decisions and limits

- Dates are local calendar dates stored as ISO strings. Opening balances are fixed once referenced. A refund reduces net expense in its posting period, and its receiving account reflects the inflow on that date.
- Statement source and optional external references are supported by the model. Phase 2 uses demo and manual entries. The dashboard’s upcoming schedule, budget limits, and goal targets remain planned demonstration inputs. The goal preview allocates the current demo savings balance across those targets.
- Storage is temporary and browser-local. Detected stale snapshots are blocked from overwriting newer data. There is no multi-user or multi-device synchronization.
- Events & Functions and Statement Import were placeholders at the end of Phase 2. Phase 3 implements both.

## Phase 3 decisions and limits

- Pending vendor commitments and promised contributions are plan amounts. The ledger provides net payments and receipts. Gross expenses are tracked separately from net event cost and projected funding.
- Statement extraction uses fictional fixtures. File selection uses extension and size metadata. The production service worker precaches the app shell and bundled assets.
- Import and undo require a successful browser snapshot write before Redux changes. Browser data is local to one profile and origin. Installation on physical devices and Safari testing remain unverified.
- The baseline UI failures were five-second timeouts under parallel load. With two Vitest workers, the same tests passed without changing their timeouts. The worker cap is configured in `frontend/vite.config.ts`.
- Vite/Rollup emits two existing Zod `@__PURE__` comment-position warnings and removes those comments during bundling. The dependency versions remain unchanged.

## Phase 4 operating limits

- Storage, reminders, exports, and restore run in the current browser. Backup files are unencrypted. Imports still use simulated bank statements. Authentication, cloud storage, actual statement extraction, and scheduled background notifications are future work.
- A matched loan debit can be reversed and entered again to correct its split. Historical loan openings are fixed after creation. Loan estimate accuracy depends on the correct principal, rate, schedule, and fees. Tracked net worth covers recorded accounts and liabilities.
- A valid Phase 3 snapshot gains the November budget and category caps without adding actual entries or sample loan debt. Fresh and reset demo datasets also include sample recurring schedules, backed reservations, and an illustrative existing vehicle liability. The November income and expense baseline remains the same.
- RTK Query and REST integration can reuse the typed commands, calculations, schema validation, stable keys, and source metadata. Database transactions, authentication, concurrency checks, and server-side command validation belong to the next approved phase.
