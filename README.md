# MD FinTrack

MD FinTrack is a personal finance tracker for Indian households. Phase 4 adds budgets, recurring payments, savings goals, loans, reports, and data settings to the responsive dashboard, ledger, event workspaces, and demo statement import.

MD FinTrack offers a signed-in PostgreSQL workspace and a separate browser-local demo. See [local development](docs/LOCAL_DEVELOPMENT.md), the [REST API](docs/API.md), and the [database schema and ERD](docs/DATABASE_SCHEMA.md).

Signed-in workspaces can map and review generic INR PDF, CSV, and XLSX statements before posting. The PDF importer can unlock a statement with its user password and read scanned English pages locally. The demo uses fictional fixtures. [Statement import walkthrough](docs/STATEMENT_IMPORT.md)

Statement review explains category suggestions using workspace rules, consistent manual history, and a local merchant dictionary. Users can accept or override suggestions and remember preferences when they post a reviewed row. [Categorization walkthrough](docs/CATEGORIZATION.md)

The [security review](docs/SECURITY_REVIEW.md), [performance results](docs/PERFORMANCE.md), [recovery guide](docs/RECOVERY.md), and [production checklist](docs/PRODUCTION_READINESS.md) cover release verification and operating limits.

## Local development

Use Node.js 22.13 or newer from a supported LTS line and npm. In Windows PowerShell, the `npm.cmd` shim works with the default restrictive execution policy.

Start PostgreSQL and the backend using the [full-stack startup instructions](docs/LOCAL_DEVELOPMENT.md). Run `npm.cmd run dev --prefix frontend` in a separate terminal, then open `http://127.0.0.1:5173`. Sign in, register an empty workspace, or choose **Explore demo**. Direct demo access is available at `/demo`.

| Command                    | Purpose                                                        |
| -------------------------- | -------------------------------------------------------------- |
| `npm.cmd run lint`         | ESLint                                                         |
| `npm.cmd run typecheck`    | Strict TypeScript checks                                       |
| `npm.cmd test`             | Vitest and React Testing Library with two workers              |
| `npm.cmd run format:check` | Prettier                                                       |
| `npm.cmd run build`        | TypeScript, Vite production bundle, and offline asset manifest |
| `npm.cmd run preview`      | Serve the production build locally                             |

## Website and mobile installation

The production build can be installed from a compatible browser after it loads over HTTPS or on localhost. On Android, open the browser menu and choose **Install app** or **Add to Home screen** when available. On iPhone, open the site in Safari and choose **Share**, then **Add to Home Screen**. To open it on a separate phone, the browser needs a reachable HTTPS origin. Basic responsive browsing also works without an installation.

The app caches its production shell and static assets for reopening offline. The demo v3 snapshot stores its financial records in the current browser. Signed-in records come from PostgreSQL and use an in-memory query cache. **Settings → Workspace data** offers deliberate browser migration, workspace export, and password-confirmed restore. Exported JSON backups are unencrypted. **Reset demo data** is available in demo settings.

**Statement Import uses synthetic fixtures in either mode.** File selection validates format and size metadata. In a signed-in workspace the server classifies the synthetic rows, checks duplicates, and confirms import and undo.

## Stack and layout

React, TypeScript, Vite, Tailwind CSS, shadcn/ui, Redux Toolkit, React Router, Recharts, Lucide, React Hook Form, Zod, and date-fns. ESLint and Prettier check source consistency.

- `frontend/src/app` contains app routing, navigation definitions, and shared state.
- `frontend/src/layouts` and `frontend/src/components` contain the shell and primitives.
- `frontend/src/features/financial` contains the data models, validated commands, shared calculations, demo seed, and persistence adapter.
- `frontend/src/features` contains the dashboard, transactions, monthly expenses, categories, accounts, and theme.
- `frontend/src/features/events` contains event workspaces and their budget, vendor, and contribution workflows.
- `frontend/src/features/statement-import` contains the demo extractor, file mapping, review, merchant rules, batch commands, and history. The authenticated parser registry and workers live in `backend/src/statements`.
- `frontend/src/features/planning` contains budgets, recurrence, savings, loans, reports, settings, and their command and export helpers.
- `frontend/src/mocks` contains fictional ledger fixtures.
- `frontend/public` contains app icons and the web manifest.
- `docs` contains product, design, implementation, and status notes.

## Manual verification

For the authenticated walkthrough, see [full-stack verification](docs/FULL_STACK.md). The steps below use the existing November demo at `/demo`.

1. **Dashboard** Select November 2026. In a freshly reset demo, expect ₹85,000 income, ₹50,500 expenses, and ₹34,500 surplus. Add a ₹500 regular food expense. Check ₹51,000 expenses, ₹34,000 surplus, and ₹6,000 remaining budget. Refresh and confirm the entry remains.
2. **All Transactions** Search for the new merchant, open its details, edit the amount, and duplicate it. The duplicate should open prefilled. Cancel it, then delete the original using confirmation. Try sorting, switching page size, selecting visible records, and assigning a category to compatible rows. On mobile, use the Filters drawer.
3. **Categories** Create an expense category and subcategory. Assign an expense, rename the category, and verify the new name appears in history. Archive the category and check that the expense still displays it while the new-transaction form omits it.
4. **Accounts** Create a demo account with an opening date on or before your test transaction. Open Details, add a transaction, then transfer to a second account. Check each balance and the history link. Repeat with the credit card as destination to verify outstanding falls and spending totals stay the same. Try archiving an unused account.
5. **Refunds** From All Transactions, add a refund linked to your own test expense and test a partial amount. A refund in the next month reduces that month’s net spending. Try to exceed the remaining refundable amount or delete the original alone and confirm both are blocked.
6. **Monthly Expenses** Switch months, select Event expenses, try a custom range, open a category link, and expand a day. Change the theme and verify the sidebar, forms, charts, and cards at phone, tablet, and desktop widths.
7. **Events & Functions** Create a family function with a ₹1,00,000 budget and post a ₹10,000 catering expense dated in November 2026. Check the ₹90,000 remaining budget and increased event spending. Assign a regular expense to the event and verify the overall amount stays the same. Add an allocation, lower the overall budget, and check the warning. Archive and restore the event.
8. **Vendors and contributions** In the event, create a ₹60,000 vendor commitment and record a ₹20,000 advance. Check ₹40,000 pending, then record a linked refund to see the amount change. Promise ₹15,000 as a non-repayable contribution and record ₹10,000 received. Verify the receiving account and net event cost change while gross expenses stay the same.
9. **Statement Import** Select a demo bank account and November 2026, choose the everyday fixture, and use **Use demo statement**. Review and confirm the three rows. Net expenses should rise by ₹3,249. Repeat the fixture to see confirmed duplicates. Use **Manage rules** or the optional learning checkbox to save an explicit categorization rule.
10. **Import history and undo** Open the batch details and its ledger entries. Undo an unmodified batch and check the financial figures revert and history reports **Undone**. Edit an imported row in another batch or link a refund to it, then verify undo explains the dependency.
11. **Budgets** Open November 2026 and check ₹45,000 planned, ₹38,500 spent, and ₹6,500 remaining in a fresh demo. Add a category and a subcategory limit and open their transactions. Choose December, copy November’s budget, and check that spending stays derived from December entries.
12. **Recurring Expenses** Add a ₹799 internet bill due today. Check the Upcoming and Calendar views and confirm the account balance is unchanged. Record the payment and check that Payment history shows Paid and the ledger has one ₹799 expense. On another occurrence, link a compatible existing expense and confirm the ledger count stays the same. Try rescheduling, skipping, and reopening an occurrence.
13. **Savings Goals** Create a ₹3,00,000 car goal linked to savings. Reserve ₹10,000 and check that available funds fall while the account balance stays the same. Release the funds, then use **Transfer and reserve** to move ₹10,000 from salary to savings. Check both account balances, funding history, and the calculator.
14. **Loans & Debts** Open the demo vehicle loan and post a ₹20,000 EMI split into ₹15,000 principal and ₹5,000 interest. Check the account, principal, and spending. Record a ₹50,000 principal-only prepayment and inspect the history. Change the calculator’s prepayment modes and confirm the ledger is unchanged. Reverse the test payments. For a new loan, start at zero tracked principal and explicitly record a disbursement.
15. **Reports & Insights** Choose Monthly cash flow and a period with the EMI test data. Compare cash outflow, principal, and interest. Try a category, event, and Indian financial year filter. Export the filtered CSV and use the browser print preview. Check tracked net worth against dated account positions.
16. **Settings, backup, and reset** Change the theme, currency display, date format, default account, and page size. Verify them on the dashboard and transaction form. Export a JSON backup, change a budget, and restore via the count preview. Try a corrupted file and confirm that the saved state stays intact. Use Reset demo data only after keeping any desired backup.
17. **PWA and layouts** Run the production preview. Test both themes at 375, 768, 1024, 1440, and 1920px. Test keyboard focus in dialogs, scroll report tables within their panels, and reopen cached routes offline after the service worker takes control.
