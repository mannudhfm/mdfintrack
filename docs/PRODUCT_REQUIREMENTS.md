# Product requirements

MD FinTrack helps a household understand monthly income, spending, budgets, and upcoming obligations in Indian rupees. Phase 1 delivers a demo dashboard and shared app shell for desktop, tablet, and mobile browsers, with home screen installation on supported devices.

- Show expense, income, surplus, and event KPIs for the selected month with prior-month changes.
- Show a six-month trend and a category breakdown for regular, event, and combined expenses.
- Show budgets, upcoming payments, recent activity, active events, savings goals, and account snapshots.
- Provide keyboard-accessible navigation, simulated search and notifications, persisted theme and sidebar preferences, and a session-only transaction form.
- Route future modules to placeholder screens.

Derive all monthly totals from integer-paise ledger entries. Event expenses are part of overall expenses. Net refunds against their categories. Transfers and principal repayments are excluded from income and expense amounts. Regular budgets cover regular spending. Income minus expenses and cash movement have separate report definitions.

## Phase 2

- Manage dated expenses, income, transfers, and linked refunds. Search, filter, sort, paginate, select, and reassign compatible transactions from the ledger.
- Create, edit, and archive categories and subcategories. Stable IDs keep historical references valid across renames. The system Others category stays active.
- Create accounts and derive positions from opening balances and dated movements. Credit outstanding is a liability. Transfers affect both sides and leave cash-flow reports unchanged. Account openings and types are fixed while referenced by transaction history.
- Analyze daily spending, six-month history, category changes, expense classification, and event scope. The dashboard and report share a month. Custom ranges are inclusive.
- Persist validated demo data in the current browser. Imported sources are represented in the model for future use. Phase 2 data entry uses the manual source.

Refunds post in the refund’s period and inherit the original expense’s category, classification, and event whenever reported. The total of linked refunds cannot exceed the original. An original and its linked refunds can be deleted together after explicit selection and confirmation.

## Phase 3

- Each event has a dedicated workspace with lifetime and monthly spending, allocations, categorization, vendors, and contributions. Archive preserves the event and its history. Removing an allocation keeps the associated ledger records.
- Refunds inherit the original expense’s event, vendor, and budget attribution. Vendor commitments count as expenses when paid. A received, non-repayable contribution posts once to the Event Contribution income category. Promises and unpaid commitments are separate from actuals.
- The import wizard uses fictional fixtures, explicit review of ambiguous movements, and a confirmation step. Imported rows carry their source metadata. Duplicate checks apply across the current extract, ledger, and active import batches.
- Undo removes only eligible imported rows after confirming their impact and retains the historical batch status.

## Phase 4

- Regular monthly budgets use same-period net expenses and exclude event expenses. A parent limit covers all its subcategories. A nested limit is counted within its parent cap. A subcategory limit with no parent cap contributes to the top-level allocation total.
- Schedules and skipped payments carry no actual spending. A posted expense or an explicit match pays one stable occurrence. Schedule edits keep historical occurrences. EMI obligations come from loans, with in-app reminders.
- Savings reservations reduce the funds available for other goals. Actual transfers move ledger balances. Release records preserve funding history. Backed funds contribute to tracked net worth through their original asset accounts.
- Loans track dated opening principal and grouped disbursements, EMI splits, prepayments, and fees. Transferred principal reduces debt. Interest and fees post as regular expenses. Calculators use hypothetical data independent of the ledger.
- Reports cover 11 views, chart and table summaries, filters, local CSV exports, and browser printing. Consolidated cash tracks cash movement through asset accounts. Account views include transfers in their account-specific direction.
- Settings control appearance, INR and date display, defaults, and in-app reminders. Backup restore previews and validates a complete supported snapshot before replacement. Phase 4 uses fictional data and local persistence.

## Phase 5A–5E

- Provide a local Express service with liveness, readiness, and development API documentation.
- Store the financial model in workspace-qualified PostgreSQL records. Enforce financial relationship integrity and preserve integer paise and posting dates.
- Separate local development and test databases.
- Register a personal workspace with an empty ledger. Authenticate with an HTTP-only cookie and protect writes with browser-bound CSRF. Authorize financial reads and writes against the active owner workspace.
- Expose core and advanced financial workflows through the REST API. Reuse the browser financial rules and commit grouped changes atomically with audit records, revision checks, and retry protection. Keep the current browser persistence flow available until Phase 5F–5G is approved.
