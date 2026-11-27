# MD FinTrack

MD FinTrack is a personal finance tracker for Indian households. Phase 2 adds transactions, accounts, categories, and monthly analysis to the responsive dashboard and installable progressive web app.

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
| `npm.cmd test` | Vitest and React Testing Library |
| `npm.cmd run format:check` | Prettier |
| `npm.cmd run build` | TypeScript, Vite production bundle, and offline asset manifest |
| `npm.cmd run preview` | Serve the production build locally |

## Website and mobile installation

The production build can be installed from a compatible browser after it loads over HTTPS or on localhost. On Android, open the browser menu and choose **Install app** or **Add to Home screen** when available. On iPhone, open the site in Safari and choose **Share**, then **Add to Home Screen**. To open it on a separate phone, the browser needs a reachable HTTPS origin. Basic responsive browsing also works without an installation.

The app caches production assets for reopening offline. Transactions, accounts, categories, and the selected month persist in a versioned browser snapshot. Theme and sidebar preferences also persist. Use fictional data only. Browser storage is local to this origin and profile, and browser or site-data resets can erase it. **Accounts → Reset demo data** replaces the financial dataset after confirmation.

## Stack and layout

React, TypeScript, Vite, Tailwind CSS, shadcn/ui, Redux Toolkit, React Router, Recharts, Lucide, React Hook Form, Zod, and date-fns. ESLint and Prettier check source consistency.

- `frontend/src/app` contains app routing, navigation definitions, and shared state.
- `frontend/src/layouts` and `frontend/src/components` contain the shell and primitives.
- `frontend/src/features/financial` contains the data models, validated commands, shared calculations, demo seed, and persistence adapter.
- `frontend/src/features` contains the dashboard, transactions, monthly expenses, categories, accounts, and theme.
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
