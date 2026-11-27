# Product requirements

MD FinTrack helps a household understand monthly income, spending, budgets, and upcoming obligations in Indian rupees. Phase 1 delivers a demo dashboard and shared app shell for desktop, tablet, and mobile browsers, with home screen installation on supported devices.

- Show expense, income, surplus, and event KPIs for the selected month with prior-month changes.
- Show a six-month trend and a category breakdown for regular, event, and combined expenses.
- Show budgets, upcoming payments, recent activity, active events, savings goals, and account snapshots.
- Provide keyboard-accessible navigation, simulated search and notifications, persisted theme and sidebar preferences, and a session-only transaction form.
- Route future modules to placeholder screens.

Derive all monthly totals from integer-paise ledger entries. Event expenses are part of overall expenses. Net refunds against their categories. Transfers and repayments are excluded from income and expense amounts. Regular budgets cover regular spending. Surplus describes monthly cash flow, while savings targets and accounts use their own figures.

## Phase 2

- Manage dated expenses, income, transfers, and linked refunds. Search, filter, sort, paginate, select, and reassign compatible transactions from the ledger.
- Create, edit, and archive categories and subcategories. Stable IDs keep historical references valid across renames. The system Others category stays active.
- Create accounts and derive positions from opening balances and dated movements. Credit outstanding is a liability. Transfers affect both sides and leave cash-flow reports unchanged. Account openings and types are fixed while referenced by transaction history.
- Analyze daily spending, six-month history, category changes, expense classification, and event scope. The dashboard and report share a month. Custom ranges are inclusive.
- Persist validated demo data in the current browser. Imported sources are represented in the model for future use. Phase 2 data entry uses the manual source.

Refunds post in the refund’s period and inherit the original expense’s category, classification, and event whenever reported. The total of linked refunds cannot exceed the original. An original and its linked refunds can be deleted together after explicit selection and confirmation. Event associations are limited to the existing demo event.

Phase 3 requires approval. Planned work starts with Events & Functions and can prepare a durable ledger migration. Backend integration remains future work.
