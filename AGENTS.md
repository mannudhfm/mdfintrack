# MD FinTrack contributor guide

The repository contains the React and strict TypeScript frontend under `frontend/` and project documentation under `docs/`. Keep routing and the Redux store in `src/app`, the shared shell in `src/layouts`, reusable shadcn/ui primitives in `src/components/ui`, and dashboard behavior in `src/features/dashboard`.

Use npm, Vite, Tailwind CSS, React Router, Redux Toolkit, Recharts, Lucide, React Hook Form, Zod, and date-fns. Use Vitest and React Testing Library for behavior and finance checks. On Windows PowerShell, use `npm.cmd` when script execution policy blocks the npm shim.

- Keep finance values in integer paise and use the shared INR and date formatters.
- Derive demo totals from `state.financial.data`. Authenticated presentation uses the authorized RTK Query projection and server totals. Keep transient UI state local and keep stable record IDs, source metadata, and original transaction references.
- Private writes use the API revision and idempotency key. The versioned browser repository serves only explicit demo mode and browser migration. Keep API data out of persistent client caches.
- Preserve keyboard focus and semantic labels. Use design tokens for both themes and check layouts down to a 320px viewport.
- Use fictional demo data. Keep statement documents and environment files out of Git.
- Keep vendor and contribution actuals in the shared ledger. Demo file selection uses metadata and fictional fixtures. Signed-in CSV, XLSX, and PDF extraction uses an expiring workspace- and session-bound preview. The approved saved PDF feature retains one encrypted original and its limited review choices per workspace for seven days after the last save. Keep extracted rows and other raw files out of persistent storage. Pass PDF passwords directly to the private endpoint without Redux, browser storage, or logging. Use the pinned local English OCR asset.
- Validate a full import or undo, save through the versioned repository, and publish the resulting state to Redux only after the save succeeds.
- Keep recurring occurrences, goal reservations, and simulations separate from booked movements. A loan owns one liability account. Disbursement and principal repayment use paired transfers, and interest and fees use regular expenses.
- Commit grouped planning mutations, imports, reversals, and authenticated restore on the server before publishing success. Demo operations commit through the browser repository. Reset is a demo-only action.
- Obtain approval before Phase 7. Leave the local repository without remotes unless the user requests one.
- Preserve original statement descriptions and source identities when suggesting categories. Learn explicit preferences only through confirmed rows. Keep optional provider traffic disabled until the user approves an external integration and consent flow.
- Every server financial mutation must run through `withWorkspaceWrite` after authorization. Use its transaction client for all workspace-qualified reads and writes, including idempotency and audit records. Keep network calls outside the lock.
- Keep integration tests on the isolated PostgreSQL test service. Verify the live test database and restricted role before fixtures or cleanup. Keep runtime and migration credentials separate.
- Use the isolated test service for benchmarks and recovery drills. Run deliberate PostgreSQL downtime checks in a separate test window.

Start with [README](README.md), [product requirements](docs/PRODUCT_REQUIREMENTS.md), [UI design](docs/UI_DESIGN.md), [design system](docs/DESIGN_SYSTEM.md), [implementation plan](docs/IMPLEMENTATION_PLAN.md), and [project status](docs/PROJECT_STATUS.md). Update status when scope, verification, or known issues change.
