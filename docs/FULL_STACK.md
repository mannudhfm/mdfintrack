# Signed-in MD FinTrack

Use one browser origin for the app and its API. For the local setup, start PostgreSQL, start Express with `AUTH_ORIGIN=http://127.0.0.1:5173`, then start Vite. Open `http://127.0.0.1:5173`. Vite forwards `/api` to the loopback backend and preserves the browser's Origin. [Local development](LOCAL_DEVELOPMENT.md)

Signed-in PDF uploads run as process-local private jobs. The wizard polls the same origin for page progress and sends a supplied PDF password by a direct CSRF-protected request outside the Redux action stream. A ready job hands off to the existing statement review and atomic posting workflow. The service worker continues to bypass private API traffic. [PDF import API](API.md#binary-statement-uploads)

The shared categorizer runs against the server-authorized snapshot for signed-in reviews and the fictional ledger in demo mode. The browser can change unconfirmed categorization choices. The server revalidates all selected rows and saves opted-in merchant preferences with the financial commit. [Categorization](CATEGORIZATION.md)

## Routes and data sources

| Route                                                             | Purpose                                                                     |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `/login`, `/register`                                             | Sign in, register a personal workspace, or enter the demo                   |
| `/`                                                               | Signed-in dashboard                                                         |
| `/transactions`, `/accounts`, `/categories`, `/monthly-expenses`  | Core ledger tools                                                           |
| `/events`, `/events/:eventId`, `/import`                          | Event workspaces and signed-in CSV, XLSX, or synthetic statement import     |
| `/budgets`, `/recurring`, `/goals`, `/loans/:loanId?`, `/reports` | Planning and reporting                                                      |
| `/settings`, `/settings/security`                                 | Preferences, migration, backup and restore, password and session management |
| `/demo` and its child routes                                      | Browser-local demo with its own ledger and reset control                    |

The route gate loads the current session and verifies that the workspace matches it before mounting the private shell. A signed-out request goes to sign-in with a screened internal return path. Expiration clears private state and shows a distinct sign-in message. A connectivity error offers retry or explicit demo navigation. Switching modes opens a separate document and store. Starting or resetting the demo never writes to PostgreSQL.

## Client architecture

`src/app/api.ts` configures the RTK Query base API. `finance-api.ts` adds financial endpoints and dependency tags. The browser obtains signed CSRF tokens from the backend and holds them in memory. A mutation rejected for CSRF can bootstrap once and repeat. There is no automatic retry for an uncertain financial write. The same logical submission retains its idempotency key and original request in memory until a definitive outcome. A stale revision refreshes affected queries and prompts the user to reopen the editor.

An authorized projection supplies accounts, categories, and relationships to presentation components. Dashboard, transactions, accounts, monthly expenses, and settings use the reference projection without ledger rows or import receipts. PostgreSQL provides filtered pages, counts, totals, and linked original expenses. Dashboard, account positions and history, and monthly totals use dedicated queries. The expanded monthly day and refund picker retrieve posting pages on demand. Complex reporting and planning screens still request the full projection. [Performance measurements](PERFORMANCE.md)

| Mutation                             | Views invalidated when affected                                                              |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| Ledger and linked posting operations | Projection, ledger pages, accounts, dashboard, monthly expenses, reminders, budgets, reports |
| Budgets                              | Projection, dashboard, budgets, reports                                                      |
| Preferences                          | Settings, projection, dashboard, budgets, reports                                            |
| Merchant rules                       | Projection for future reviews                                                                |
| Migration or restore                 | Projection and all ledger-derived views                                                      |

The HTTP-only cookie is the session authority. The service worker bypasses `/api`. The shell's precache contains static files. Private responses use `Cache-Control: no-store`, and private data is not saved to the browser ledger. Sign-out, expiry, or a session change aborts in-flight work and resets query state. Same-origin tabs receive a session-change signal without credentials. While offline, private mutations are blocked and the demo remains separately available.

## Manual walkthrough

1. Visit a protected route while signed out. Register with fictional details, then reload the route. The workspace starts with starter categories and an empty ledger. Under **Settings → Account and security**, try changing a password, listing sessions, and revoking a second session. Sign out and revisit the private URL.
2. Open **Add transaction** in the empty workspace and start entering an expense. Select **Add account** in the account field or **Add account to continue** below the draft. Enter the opening balance and date, then save the account. The draft selects it automatically. Select **Add transaction** to post the expense. Verify the dashboard, account position, and filtered transaction history. Open a second session to verify the posting is shared, then verify workspace isolation with a separate user.
3. Open **Explore demo** and load its dashboard. Return to an eligible empty signed-in workspace. Under **Settings → Workspace data**, download the browser copy and preview migration. Inspect the destination and counts before confirming. Repeat the operation to verify replay handling. The browser dataset remains available.
4. For November 2026, check ₹85,000 income, ₹50,500 total expenses, ₹34,500 surplus, and ₹6,500 remaining budget. Post a ₹500 regular food expense dated in November. Check ₹51,000 expenses, ₹34,000 surplus, and ₹6,000 remaining. Use the transaction filter and account details to locate the posting.
5. With one account, start a transfer and add a second account from the same form. Confirm the destination is selected and the amount stays in the draft. Test a credit card repayment and a partial refund linked to an original expense. Check the balances, expense-category totals, and refund dependency checks. Edit an existing record in a second session while a form is open, then submit the older form and inspect the conflict message. Reopen the editor to review the latest data.
6. Exercise events and contributions, statement mapping and undo, monthly budget copying, recurring payment matching, funded goals, loans, and report export through the signed-in routes. Check that loan calculations and reservations do not create ordinary expenses. [Statement import walkthrough](STATEMENT_IMPORT.md)
7. Export a JSON workspace backup to a private location. Make a financial edit, select the original file, preview the replacement, and confirm with the current password. Compare the restored records and ensure the session remains active. Try a malformed JSON file and verify current records are unchanged.
8. Open the production preview and wait for the service worker. In browser developer tools, go offline, reload the private route, and check the connection message. Open the demo offline. Inspect Cache Storage for static assets and confirm private API routes are absent.
9. With the browser online and a transaction editor open, stop the local API with **Ctrl+C**. Submit the draft and verify the connectivity error. Reload, restart the API, and select **Try again**. Confirm the failed submission created no transaction and the demo data stayed intact.

Backups are unencrypted. Restore changes only the current workspace's financial data and selected month. Authentication, membership, active sessions, and audit history remain intact. The backup import limit is 10 MiB. Older backups can contain only source metadata that the original format captured. [Recovery procedure](RECOVERY.md)

## Automated checks

Run the standard frontend and backend tests plus `npm.cmd run test:integration --prefix backend` and `npm.cmd run test:browser --prefix backend`. Build the production frontend before running the browser suite. The browser runner uses the isolated PostgreSQL service and synthetic users. [Local development](LOCAL_DEVELOPMENT.md)

The responsive suite checks 18 routes, including event and loan detail, and the migration and restore dialogs at 320, 375, 768, 1024, 1440, and 1920 pixels in light and dark themes. It exercises keyboard navigation and minimum touch target dimensions at the smallest width. The optional axe-core scan covers WCAG 2.0 and 2.1 A and AA automated rules. Chromium additionally uses its installability API. Safari and physical devices require separate verification. [Browser test setup](LOCAL_DEVELOPMENT.md)
