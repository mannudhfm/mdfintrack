# Phase 5B database schema

The [Prisma schema](../backend/prisma/schema.prisma) maps 29 PostgreSQL tables. The [SQL migration](../backend/prisma/migrations/20261127000100_financial_foundation/migration.sql) defines the authoritative data constraints, triggers, and indexes. Prisma fields that expose an inverse collection on a compound relationship still follow the narrower PostgreSQL uniqueness constraint.

PDF import uses the existing statement batch, row metadata and idempotency receipt tables. The source key starts with `pdf:` and the row ID records the page, line and text or OCR method. The existing import confirmation and undo retain their workspace lock and financial constraints. Jobs, original files, passwords and unconfirmed previews live outside PostgreSQL. Phase 6D–6F requires no migration.

Phase 6G uses the existing workspace-qualified merchant rule table. Remembering an explicit preference during import runs in the same locked financial mutation as the batch and postings. Historical matching reads compatible manual entries from the authorized workspace snapshot. Suggestions, normalized preview labels and optional provider metadata require no schema migration.

The Phase 5B catalog check confirmed 29 application tables, 75 valid indexes, and six enabled application triggers in each database. Both applied migration checksums matched the SQL file. The five adjusted Prisma inverse relationships retain the following validated database constraints.

| Relationship      | Workspace-qualified foreign key                                                                                                               | Source uniqueness                               |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Loan liability    | `loan(workspace_id, liability_id, liability_kind)` → `account(workspace_id, id, kind)`                                                        | One loan per liability account                  |
| Loan payment leg  | `loan_payment_leg(workspace_id, transaction_id, posting_date, transaction_kind)` → `ledger_transaction(workspace_id, id, posting_date, kind)` | One loan leg per transaction                    |
| Recurring payment | `recurring_occurrence(workspace_id, transaction_id, transaction_kind)` → `ledger_transaction(workspace_id, id, kind)`                         | One recurring occurrence per linked transaction |
| Savings transfer  | `savings_allocation(workspace_id, transfer_id, transfer_kind)` → `ledger_transaction(workspace_id, id, kind)`                                 | One allocation per linked transfer              |
| Default account   | `workspace_preference(workspace_id, default_account_id)` → `account(workspace_id, id)`                                                        | One preference row per workspace                |

## Relationships

```mermaid
erDiagram
  APP_USER ||--o{ SESSION : authenticates
  APP_USER ||--o| USER_PREFERENCE : customizes
  APP_USER ||--o| WORKSPACE_MEMBER : owns
  WORKSPACE ||--o| WORKSPACE_MEMBER : grants
  WORKSPACE ||--o| WORKSPACE_PREFERENCE : configures
  WORKSPACE ||--o{ ACCOUNT : owns
  WORKSPACE ||--o{ CATEGORY : owns
  WORKSPACE ||--o{ EVENT : owns
  WORKSPACE ||--o{ MONTHLY_BUDGET : plans
  WORKSPACE ||--o{ IDEMPOTENCY_RECORD : deduplicates
  WORKSPACE ||--o{ MIGRATION_RECORD : tracks
  WORKSPACE o|--o{ AUDIT_LOG : scopes
  APP_USER o|--o{ AUDIT_LOG : acts
  CATEGORY ||--o{ SUBCATEGORY : contains
  ACCOUNT ||--o{ LEDGER_TRANSACTION : posts
  ACCOUNT o|--o{ LEDGER_TRANSACTION : receives_transfer
  CATEGORY o|--o{ LEDGER_TRANSACTION : classifies
  SUBCATEGORY o|--o{ LEDGER_TRANSACTION : refines
  LEDGER_TRANSACTION o|--o{ LEDGER_TRANSACTION : original_expense
  EVENT ||--o{ EVENT_ALLOCATION : allocates
  EVENT ||--o{ VENDOR : commits
  EVENT ||--o{ CONTRIBUTION : receives
  EVENT o|--o{ LEDGER_TRANSACTION : scopes
  VENDOR o|--o{ LEDGER_TRANSACTION : paid_by
  CONTRIBUTION o|--o{ LEDGER_TRANSACTION : received_as
  EVENT_ALLOCATION o|--o{ LEDGER_TRANSACTION : assigned
  CATEGORY ||--o{ MERCHANT_RULE : chooses
  ACCOUNT ||--o{ IMPORT_BATCH : imports_to
  IMPORT_BATCH ||--o{ IMPORT_ROW : contains
  LEDGER_TRANSACTION o|--o| IMPORT_ROW : live_entry
  MONTHLY_BUDGET ||--o{ CATEGORY_BUDGET : caps
  CATEGORY ||--o{ CATEGORY_BUDGET : scoped_to
  RECURRING_ITEM ||--o{ RECURRING_OCCURRENCE : schedules
  LEDGER_TRANSACTION o|--o| RECURRING_OCCURRENCE : pays
  SAVINGS_GOAL ||--o{ SAVINGS_ALLOCATION : reserves
  ACCOUNT ||--o{ SAVINGS_ALLOCATION : funds
  LEDGER_TRANSACTION o|--o| SAVINGS_ALLOCATION : linked_transfer
  ACCOUNT ||--o| LOAN : liability
  LOAN ||--o{ LOAN_PAYMENT : records
  LOAN_PAYMENT ||--|{ LOAN_PAYMENT_LEG : groups
  LEDGER_TRANSACTION ||--o| LOAN_PAYMENT_LEG : posts
```

## Keys, invariants, and history

Unless otherwise noted, a financial table has primary key `(workspace_id, id)`, a workspace foreign key, and workspace-qualified foreign keys for each private relationship. The foreign keys prevent cross-workspace links and restrict deletion of referenced rows. Archive flags preserve history. Version columns are available for optimistic edit checks in the financial API phase.

| Table                  | Key and purpose                             | Additional constraints, indexes, and history                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app_user`             | UUID user identity                          | Unique trimmed lowercase email. Stores a password hash.                                                                                                                                                                       |
| `session`              | UUID linked to a user                       | Unique 32-byte token hash, ordered timestamps, expiry and user indexes, revocation timestamp.                                                                                                                                 |
| `workspace`            | UUID tenant and write lock                  | Personal workspace, INR, Asia/Kolkata default, monotonic revision managed by the repository.                                                                                                                                  |
| `workspace_member`     | Workspace and user                          | One owner per personal workspace and one personal workspace per user.                                                                                                                                                         |
| `user_preference`      | User                                        | Device-independent appearance options.                                                                                                                                                                                        |
| `workspace_preference` | Workspace                                   | Financial defaults, warning threshold, first-of-month selection, and optional same-workspace account.                                                                                                                         |
| `account`              | Asset or liability opening                  | Signed opening amount. Credit limits and billing apply to credit accounts. Opening date, amount, and type are protected once postings reference the account.                                                                  |
| `category`             | Expense or income classification            | Normalized names unique per workspace and kind. System category kinds and active flags protected.                                                                                                                             |
| `subcategory`          | Workspace, category, and ID                 | Names normalized and unique within a parent. Compound key permits the same local ID under different parents.                                                                                                                  |
| `ledger_transaction`   | Dated expense, income, transfer, or refund  | Positive paise, valid field combinations, statement external ID uniqueness, opening-date checks, bounded linked refunds. Indexed by workspace and date, source or destination account, category, event, and original expense. |
| `event`                | Dated event and optional budget             | Ordered event dates, nonnegative budget, archived history.                                                                                                                                                                    |
| `event_allocation`     | Event spending cap                          | At most one active cap for an event/category/subcategory or uncategorized label.                                                                                                                                              |
| `vendor`               | Event vendor commitment                     | Same-event reference from expense, nonnegative agreement, event/due date index.                                                                                                                                               |
| `contribution`         | Event contribution pledge                   | Positive pledge, event index. Receipt uses a ledger income row linked to the same event.                                                                                                                                      |
| `merchant_rule`        | Workspace or account categorization rule    | Category kind follows debit or credit direction. Active rules indexed by direction and priority.                                                                                                                              |
| `import_batch`         | Statement import history                    | Account and period index, row-count checks, and ordered undo timestamp.                                                                                                                                                       |
| `import_row`           | Batch receipt and optional live ledger link | Unique source row per batch. Active identity and reference hashes are unique per workspace. Clear the live pointer during undo and retain the historical transaction ID and revision.                                         |
| `monthly_budget`       | Workspace and month                         | Nonnegative amount, warning percentage range, and first-of-month key.                                                                                                                                                         |
| `category_budget`      | Parent category or subcategory cap          | Same-workspace month reference. Parent-only allocation keys use null-aware uniqueness.                                                                                                                                        |
| `recurring_item`       | Recurring schedule                          | Bounded interval, reminder lead, and ordered schedule dates.                                                                                                                                                                  |
| `recurring_occurrence` | One scheduled instance                      | Unique original due date per item, unique optional regular-expense candidate, and due date index. A skipped occurrence cannot link a payment.                                                                                 |
| `savings_goal`         | Funding target                              | Positive target amount and ordered dates. Optional funding account is workspace-scoped.                                                                                                                                       |
| `savings_allocation`   | Reserve or release record                   | Positive amount, optional unique transfer link, account/date and goal/date indexes.                                                                                                                                           |
| `loan`                 | Terms and dedicated liability               | Unique loan-kind liability account, bounded rate and term.                                                                                                                                                                    |
| `loan_payment`         | Disbursement, EMI, prepayment, or fee group | Only EMI rows have due dates and each loan has at most one payment per due date. Optional matched-expense snapshot preserves reversal context.                                                                                |
| `loan_payment_leg`     | Workspace, payment, and leg kind            | Each transaction can belong to only one loan leg. Dates must match the payment. Principal is a transfer and interest/fees are expenses. Deferred checks verify complete, directionally valid groups using one asset account.  |
| `audit_log`            | UUID audit event                            | Optional actor/workspace, request identifier, and date indexes. Runtime role has read and append privileges.                                                                                                                  |
| `idempotency_record`   | Workspace, operation, and key               | 32-byte request fingerprint and stored success result. Written with the operation when the APIs are implemented.                                                                                                              |
| `migration_record`     | Workspace and dataset fingerprint           | Source schema version and recorded row counts. Supports repeat-safe browser migration in 5G.                                                                                                                                  |

Dates use `DATE`. Audit, session, and record timestamps use UTC `TIMESTAMPTZ`. Monetary columns use `BIGINT` paise. The v3 per-record bounds and the aggregate cap of ₹9,99,99,99,999.99 remain in place. Aggregate SQL selects exact decimal text for conversion through the paise range helper. Derived reports can use a separately checked safe bound.

## Workspace write contract

Every financial mutation calls `withWorkspaceWrite` after authenticating the owner and resolving the workspace. It takes a PostgreSQL row lock on the workspace before reading mutable financial state. The callback uses the supplied transaction client and qualifies every read and write by that workspace. It checks dependencies, performs every posting and related write, and includes the audit and idempotency entries in the same transaction. The helper validates the absolute opening sum and ledger amount sum, then advances the workspace revision. A replay returns the recorded result at its original revision. A failure rolls back the entire operation.

The helper uses Read Committed so a second writer sees the first writer's committed data after acquiring the lock. Independent workspaces use independent locks. Keep transaction callbacks short and free of external I/O. Lock conflicts and stale revisions have explicit API errors. Money availability, loan principal limits, and eligibility across recurring, savings, and loan groups use the shared domain checks inside this lock. Statement import, undo, browser migration, and restore use the same write contract.

Restore detaches financial references and replaces the authorized workspace's financial records in a single transaction. It preserves authentication, membership, audit history, and migration fingerprints. PostgreSQL constraint rejection rolls the replacement back. Workspace backups preserve statement source metadata for archived import receipts when it exists.

Phase 6 uses the existing import batches and receipts for CSV and XLSX. The statement key records the format, digest, and sheet. Each receipt retains stable source identifiers and optional references. Drafts remain in memory. The Phase 5B migration and workspace-qualified constraints govern confirmed records and undo. [Statement retention](STATEMENT_IMPORT.md)

Financial replacement writes group changed rows in bounded batches. Refund deletions precede original expense deletions, and original expense inserts precede refund inserts. Commands still run with database constraints enabled and a single workspace revision. [Database recovery](RECOVERY.md)
