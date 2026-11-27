# Project status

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
