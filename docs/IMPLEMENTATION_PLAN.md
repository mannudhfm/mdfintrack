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
