# MD FinTrack

MD FinTrack is a personal finance tracker for Indian households. Phase 3 adds event workspaces and simulated statement import to the responsive dashboard, transaction tools, and installable progressive web app.

## Local development

Use Node.js 22.12 or newer from a supported LTS line and npm. In Windows PowerShell, the `npm.cmd` shim works with the default restrictive execution policy.

```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

Open the Local URL printed by Vite. The development server supports hot updates.

| Command | Purpose |
| --- | --- |
| `npm.cmd run lint` | ESLint |
| `npm.cmd run typecheck` | Strict TypeScript checks |
| `npm.cmd test` | Vitest and React Testing Library with two workers |
| `npm.cmd run format:check` | Prettier |
| `npm.cmd run build` | TypeScript, Vite production bundle, and offline asset manifest |
| `npm.cmd run preview` | Serve the production build locally |

## Website and mobile installation

The production build can be installed from a compatible browser after it loads over HTTPS or on localhost. On Android, open the browser menu and choose **Install app** or **Add to Home screen** when available. On iPhone, open the site in Safari and choose **Share**, then **Add to Home Screen**. To open it on a separate phone, the browser needs a reachable HTTPS origin. Basic responsive browsing also works without an installation.

The app caches approved production assets for reopening offline. The v2 browser snapshot stores the ledger, accounts, categories, events, merchant rules, import history, and selected month. Valid v1 data upgrades in place after validation. Theme and sidebar preferences also persist. Use fictional data only. Browser storage is local to this origin and profile, and browser or site-data resets can erase it. **Accounts → Reset demo data** replaces the financial dataset after confirmation.

**Statement Import runs in Demo Mode.** The extractor generates fictional rows from fixtures. File selection checks format and size using metadata alone. The history contains the fixture identity and ledger links. Import and undo report success after the browser saves the full change.

## Stack and layout

React, TypeScript, Vite, Tailwind CSS, shadcn/ui, Redux Toolkit, React Router, Recharts, Lucide, React Hook Form, Zod, and date-fns. ESLint and Prettier check source consistency.

- `frontend/src/app` contains app routing, navigation definitions, and shared state.
- `frontend/src/layouts` and `frontend/src/components` contain the shell and primitives.
- `frontend/src/features/financial` contains the data models, validated commands, shared calculations, demo seed, and persistence adapter.
- `frontend/src/features` contains the dashboard, transactions, monthly expenses, categories, accounts, and theme.
- `frontend/src/features/events` contains event workspaces and their budget, vendor, and contribution workflows.
- `frontend/src/features/statement-import` contains the replaceable demo extractor, review tools, merchant rules, batch commands, and history.
- `frontend/src/mocks` contains the fictional opening ledger and planned preview inputs.
- `frontend/public` contains app icons and the web manifest.
- `docs` contains product, design, implementation, and status notes.

## Manual verification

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
