-- Phase 5B financial schema. Apply through Prisma Migrate.
BEGIN;

CREATE TABLE app_user (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(80) NOT NULL,
  email varchar(254) NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email = lower(btrim(email)) AND length(email) > 0)
);

CREATE TABLE workspace (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(80) NOT NULL,
  kind text NOT NULL DEFAULT 'personal' CHECK (kind = 'personal'),
  currency char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  created_at timestamptz NOT NULL DEFAULT now(),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

CREATE TABLE workspace_member (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  user_id uuid NOT NULL REFERENCES app_user(id),
  role text NOT NULL DEFAULT 'owner' CHECK (role = 'owner'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id),
  UNIQUE (workspace_id),
  UNIQUE (user_id)
);

CREATE TABLE user_preference (
  user_id uuid PRIMARY KEY REFERENCES app_user(id),
  theme text NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light', 'system')),
  sidebar text NOT NULL DEFAULT 'expanded' CHECK (sidebar IN ('expanded', 'collapsed'))
);

CREATE TABLE session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  authenticated_at timestamptz NOT NULL DEFAULT now(),
  idle_expires_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (created_at <= last_seen_at AND created_at <= authenticated_at AND last_seen_at <= idle_expires_at AND idle_expires_at <= expires_at),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE TABLE account (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  kind text NOT NULL CHECK (kind IN ('bank', 'savings', 'cash', 'credit', 'wallet', 'other', 'loan')),
  institution varchar(80) NOT NULL DEFAULT '',
  opening_balance bigint NOT NULL,
  opening_date date NOT NULL CHECK (opening_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  last_four varchar(4) NOT NULL DEFAULT '' CHECK (last_four ~ '^([0-9]{4})?$'),
  color varchar(7) NOT NULL DEFAULT '#a48bfc',
  icon varchar(40) NOT NULL DEFAULT 'wallet',
  notes varchar(500) NOT NULL DEFAULT '',
  archived boolean NOT NULL DEFAULT false,
  credit_limit bigint,
  billing_day integer,
  due_day integer,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, id, kind),
  CONSTRAINT opening_balance_bounds CHECK (opening_balance BETWEEN -999999999999 AND 999999999999),
  CONSTRAINT credit_limit_bounds CHECK (credit_limit BETWEEN 1 AND 999999999999),
  CHECK (billing_day BETWEEN 1 AND 31),
  CHECK (due_day BETWEEN 1 AND 31),
  CHECK ((kind = 'credit' AND credit_limit IS NOT NULL AND opening_balance >= 0) OR (kind <> 'credit' AND credit_limit IS NULL AND billing_day IS NULL AND due_day IS NULL)),
  CHECK (kind <> 'loan' OR opening_balance >= 0)
);

CREATE TABLE workspace_preference (
  workspace_id uuid PRIMARY KEY REFERENCES workspace(id),
  selected_month date CHECK (extract(day from selected_month) = 1),
  currency_display text NOT NULL DEFAULT 'Symbol' CHECK (currency_display IN ('Symbol', 'Code')),
  date_format text NOT NULL DEFAULT 'DD MMM YYYY' CHECK (date_format IN ('DD MMM YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD')),
  year_start integer NOT NULL DEFAULT 4 CHECK (year_start BETWEEN 1 AND 12),
  default_account_id varchar(160),
  page_size integer NOT NULL DEFAULT 10 CHECK (page_size IN (10, 20, 50)),
  report_period text NOT NULL DEFAULT 'Current month' CHECK (report_period IN ('Current month', 'Previous month', 'Last three months', 'Last six months', 'Calendar year', 'Indian financial year', 'Custom')),
  budget_warning integer NOT NULL DEFAULT 80 CHECK (budget_warning BETWEEN 1 AND 100),
  remind_budgets boolean NOT NULL DEFAULT true,
  remind_recurring boolean NOT NULL DEFAULT true,
  remind_overdue boolean NOT NULL DEFAULT true,
  remind_emi boolean NOT NULL DEFAULT true,
  remind_goals boolean NOT NULL DEFAULT true,
  FOREIGN KEY (workspace_id, default_account_id) REFERENCES account (workspace_id, id) 
);

CREATE TABLE category (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  kind text NOT NULL CHECK (kind IN ('expense', 'income')),
  description varchar(500) NOT NULL DEFAULT '',
  color varchar(7) NOT NULL DEFAULT '#a48bfc',
  icon varchar(40) NOT NULL DEFAULT 'tag',
  archived boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, id, kind),
  CHECK (id <> 'category-others' OR (kind = 'expense' AND NOT archived)),
  CHECK (id <> 'income-event-contribution' OR (kind = 'income' AND NOT archived))
);

CREATE TABLE subcategory (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  category_id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  archived boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, category_id, id),
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id) 
);

CREATE TABLE event (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  kind text NOT NULL,
  status text NOT NULL CHECK (status IN ('Planned', 'In progress', 'Completed', 'Cancelled')),
  description varchar(500) NOT NULL DEFAULT '',
  notes varchar(500) NOT NULL DEFAULT '',
  location varchar(120) NOT NULL DEFAULT '',
  color varchar(7) NOT NULL DEFAULT '#a48bfc',
  icon varchar(40) NOT NULL DEFAULT 'tag',
  start_date date NOT NULL CHECK (start_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  end_date date NOT NULL CHECK (end_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  budget bigint,
  archived boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  CONSTRAINT budget_bounds CHECK (budget BETWEEN 0 AND 999999999999),
  CHECK (end_date >= start_date)
);

CREATE TABLE event_allocation (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  event_id varchar(160) NOT NULL,
  label varchar(80) NOT NULL,
  category_id varchar(160),
  subcategory_id varchar(160),
  category_kind text NOT NULL DEFAULT 'expense' CHECK (category_kind = 'expense'),
  amount bigint NOT NULL,
  archived boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, event_id) REFERENCES event (workspace_id, id) ,
  UNIQUE (workspace_id, event_id, id),
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id) ,
  FOREIGN KEY (workspace_id, category_id, subcategory_id) REFERENCES subcategory (workspace_id, category_id, id) ,
  CHECK (subcategory_id IS NULL OR category_id IS NOT NULL),
  FOREIGN KEY (workspace_id, category_id, category_kind) REFERENCES category (workspace_id, id, kind) ,
  CONSTRAINT amount_bounds CHECK (amount BETWEEN 0 AND 999999999999)
);

CREATE TABLE vendor (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  event_id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  service varchar(80) NOT NULL,
  category_id varchar(160) NOT NULL,
  category_kind text NOT NULL DEFAULT 'expense' CHECK (category_kind = 'expense'),
  agreed bigint NOT NULL,
  contact varchar(120) NOT NULL DEFAULT '',
  due_date date NOT NULL CHECK (due_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  notes varchar(500) NOT NULL DEFAULT '',
  cancelled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, event_id) REFERENCES event (workspace_id, id) ,
  UNIQUE (workspace_id, event_id, id),
  FOREIGN KEY (workspace_id, category_id, category_kind) REFERENCES category (workspace_id, id, kind) ,
  CONSTRAINT agreed_bounds CHECK (agreed BETWEEN 0 AND 999999999999)
);

CREATE TABLE contribution (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  event_id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  promised bigint NOT NULL,
  notes varchar(500) NOT NULL DEFAULT '',
  cancelled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, event_id) REFERENCES event (workspace_id, id) ,
  UNIQUE (workspace_id, event_id, id),
  CONSTRAINT promised_bounds CHECK (promised BETWEEN 1 AND 999999999999)
);

CREATE TABLE ledger_transaction (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  kind text NOT NULL CHECK (kind IN ('expense', 'income', 'transfer', 'refund')),
  amount_in_paise bigint NOT NULL,
  posting_date date NOT NULL CHECK (posting_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  account_id varchar(160) NOT NULL,
  destination_account_id varchar(160),
  original_transaction_id varchar(160),
  original_kind text NOT NULL DEFAULT 'expense' CHECK (original_kind = 'expense'),
  category_id varchar(160),
  subcategory_id varchar(160),
  event_id varchar(160),
  vendor_id varchar(160),
  allocation_id varchar(160),
  contribution_id varchar(160),
  classification text CHECK (classification IN ('essential', 'non-essential')),
  merchant varchar(80) NOT NULL,
  description varchar(500) NOT NULL DEFAULT '',
  notes varchar(500) NOT NULL DEFAULT '',
  payment_method text NOT NULL CHECK (payment_method IN ('UPI', 'Cash', 'Debit card', 'Credit card', 'Bank transfer', 'Other')),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'demo', 'statement', 'statement_import')),
  external_id varchar(160),
  edit_revision integer NOT NULL DEFAULT 0 CHECK (edit_revision >= 0),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  CONSTRAINT amount_in_paise_bounds CHECK (amount_in_paise BETWEEN 1 AND 999999999999),
  UNIQUE (workspace_id, id, kind),
  UNIQUE (workspace_id, id, posting_date, kind),
  FOREIGN KEY (workspace_id, account_id) REFERENCES account (workspace_id, id) ,
  FOREIGN KEY (workspace_id, destination_account_id) REFERENCES account (workspace_id, id) ,
  FOREIGN KEY (workspace_id, original_transaction_id, original_kind) REFERENCES ledger_transaction (workspace_id, id, kind) ,
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id) ,
  FOREIGN KEY (workspace_id, category_id, subcategory_id) REFERENCES subcategory (workspace_id, category_id, id) ,
  CHECK (subcategory_id IS NULL OR category_id IS NOT NULL),
  FOREIGN KEY (workspace_id, category_id, kind) REFERENCES category (workspace_id, id, kind) ,
  FOREIGN KEY (workspace_id, event_id) REFERENCES event (workspace_id, id) ,
  FOREIGN KEY (workspace_id, event_id, vendor_id) REFERENCES vendor (workspace_id, event_id, id) ,
  FOREIGN KEY (workspace_id, event_id, allocation_id) REFERENCES event_allocation (workspace_id, event_id, id) ,
  FOREIGN KEY (workspace_id, event_id, contribution_id) REFERENCES contribution (workspace_id, event_id, id) ,
  CHECK (updated_at >= created_at),
  CHECK ((kind IN ('income', 'expense')) = (category_id IS NOT NULL)),
  CHECK ((kind = 'transfer') = (destination_account_id IS NOT NULL) AND destination_account_id IS DISTINCT FROM account_id),
  CHECK ((kind = 'refund') = (original_transaction_id IS NOT NULL)),
  CHECK ((kind = 'expense') = (classification IS NOT NULL)),
  CHECK (event_id IS NOT NULL OR (vendor_id IS NULL AND allocation_id IS NULL AND contribution_id IS NULL)),
  CHECK (kind = 'expense' OR (vendor_id IS NULL AND allocation_id IS NULL)),
  CHECK (kind IN ('income', 'expense') OR event_id IS NULL),
  CHECK (contribution_id IS NULL OR (kind = 'income' AND category_id IS NOT DISTINCT FROM 'income-event-contribution')),
  CHECK (kind <> 'income' OR ((event_id IS NOT NULL) = (contribution_id IS NOT NULL) AND (category_id = 'income-event-contribution') = (contribution_id IS NOT NULL)))
);

CREATE TABLE merchant_rule (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  match_text varchar(80) NOT NULL,
  mode text NOT NULL CHECK (mode IN ('exact', 'contains')),
  direction text NOT NULL CHECK (direction IN ('debit', 'credit')),
  account_id varchar(160),
  category_id varchar(160) NOT NULL,
  subcategory_id varchar(160),
  category_kind text NOT NULL,
  priority integer NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 999),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, account_id) REFERENCES account (workspace_id, id) ,
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id) ,
  FOREIGN KEY (workspace_id, category_id, subcategory_id) REFERENCES subcategory (workspace_id, category_id, id) ,
  CHECK (subcategory_id IS NULL OR category_id IS NOT NULL),
  FOREIGN KEY (workspace_id, category_id, category_kind) REFERENCES category (workspace_id, id, kind) ,
  CHECK ((direction = 'debit' AND category_kind = 'expense') OR (direction = 'credit' AND category_kind = 'income'))
);

CREATE TABLE import_batch (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  statement_key varchar(160) NOT NULL,
  institution varchar(80) NOT NULL,
  account_id varchar(160) NOT NULL,
  period date NOT NULL CHECK (extract(day from period) = 1),
  statement_type text NOT NULL CHECK (statement_type IN ('bank', 'credit')),
  imported_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  extracted integer NOT NULL CHECK (extracted >= 0),
  skipped_duplicates integer NOT NULL CHECK (skipped_duplicates BETWEEN 0 AND extracted),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, account_id) REFERENCES account (workspace_id, id) ,
  CHECK (undone_at IS NULL OR undone_at >= imported_at)
);

CREATE TABLE import_row (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  batch_id varchar(160) NOT NULL,
  historical_transaction_id varchar(160) NOT NULL,
  transaction_id varchar(160),
  source_row_id varchar(160) NOT NULL,
  source_reference varchar(160),
  source_description varchar(500) NOT NULL DEFAULT '',
  original_date date,
  direction text NOT NULL CHECK (direction IN ('debit', 'credit')),
  fingerprint varchar(1000) NOT NULL,
  identity_key varchar(800) NOT NULL,
  identity_hash bytea NOT NULL CHECK (octet_length(identity_hash) = 32),
  reference_key varchar(800),
  reference_hash bytea CHECK (octet_length(reference_hash) = 32),
  transaction_revision integer NOT NULL CHECK (transaction_revision >= 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, batch_id) REFERENCES import_batch (workspace_id, id) ,
  FOREIGN KEY (workspace_id, transaction_id) REFERENCES ledger_transaction (workspace_id, id) ,
  UNIQUE (workspace_id, batch_id, source_row_id),
  UNIQUE (workspace_id, transaction_id),
  CHECK (transaction_id IS NULL OR transaction_id = historical_transaction_id),
  CHECK ((reference_key IS NULL) = (reference_hash IS NULL))
);

CREATE TABLE monthly_budget (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  month date NOT NULL CHECK (extract(day from month) = 1),
  amount bigint NOT NULL,
  warning integer NOT NULL DEFAULT 80 CHECK (warning BETWEEN 1 AND 100),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, month),
  CONSTRAINT amount_bounds CHECK (amount BETWEEN 0 AND 999999999999)
);

CREATE TABLE category_budget (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  month date NOT NULL,
  category_id varchar(160) NOT NULL,
  subcategory_id varchar(160),
  category_kind text NOT NULL DEFAULT 'expense' CHECK (category_kind = 'expense'),
  amount bigint NOT NULL,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, month) REFERENCES monthly_budget (workspace_id, month) ,
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id) ,
  FOREIGN KEY (workspace_id, category_id, subcategory_id) REFERENCES subcategory (workspace_id, category_id, id) ,
  CHECK (subcategory_id IS NULL OR category_id IS NOT NULL),
  FOREIGN KEY (workspace_id, category_id, category_kind) REFERENCES category (workspace_id, id, kind) ,
  CONSTRAINT amount_bounds CHECK (amount BETWEEN 0 AND 999999999999),
  UNIQUE NULLS NOT DISTINCT (workspace_id, month, category_id, subcategory_id)
);

CREATE TABLE recurring_item (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  merchant varchar(80) NOT NULL,
  description varchar(500) NOT NULL DEFAULT '',
  notes varchar(500) NOT NULL DEFAULT '',
  amount bigint NOT NULL,
  variable boolean NOT NULL DEFAULT false,
  category_id varchar(160) NOT NULL,
  subcategory_id varchar(160),
  category_kind text NOT NULL DEFAULT 'expense' CHECK (category_kind = 'expense'),
  account_id varchar(160) NOT NULL,
  payment_method text NOT NULL,
  frequency text NOT NULL CHECK (frequency IN ('Weekly', 'Every two weeks', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly', 'Custom days')),
  interval_days integer NOT NULL CHECK (interval_days BETWEEN 1 AND 365),
  start_date date NOT NULL CHECK (start_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  first_due date NOT NULL CHECK (first_due BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  anchor_date date NOT NULL CHECK (anchor_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  end_date date,
  reminder_days integer NOT NULL CHECK (reminder_days BETWEEN 0 AND 365),
  status text NOT NULL CHECK (status IN ('Active', 'Paused', 'Completed', 'Archived')),
  subscription boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id) ,
  FOREIGN KEY (workspace_id, category_id, subcategory_id) REFERENCES subcategory (workspace_id, category_id, id) ,
  CHECK (subcategory_id IS NULL OR category_id IS NOT NULL),
  FOREIGN KEY (workspace_id, category_id, category_kind) REFERENCES category (workspace_id, id, kind) ,
  FOREIGN KEY (workspace_id, account_id) REFERENCES account (workspace_id, id) ,
  CONSTRAINT amount_bounds CHECK (amount BETWEEN 1 AND 999999999999),
  CHECK (first_due >= start_date AND anchor_date >= start_date AND (end_date IS NULL OR end_date >= first_due))
);

CREATE TABLE recurring_occurrence (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  item_id varchar(160) NOT NULL,
  scheduled_date date NOT NULL CHECK (scheduled_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  due_date date NOT NULL CHECK (due_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  skipped boolean NOT NULL DEFAULT false,
  transaction_id varchar(160),
  transaction_kind text NOT NULL DEFAULT 'expense' CHECK (transaction_kind = 'expense'),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, item_id) REFERENCES recurring_item (workspace_id, id) ,
  FOREIGN KEY (workspace_id, transaction_id, transaction_kind) REFERENCES ledger_transaction (workspace_id, id, kind) ,
  UNIQUE (workspace_id, item_id, scheduled_date),
  UNIQUE (workspace_id, transaction_id),
  CHECK (NOT skipped OR transaction_id IS NULL)
);

CREATE TABLE savings_goal (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  kind text NOT NULL,
  amount bigint NOT NULL,
  target_date date NOT NULL CHECK (target_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  start_date date NOT NULL CHECK (start_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  linked_account_id varchar(160),
  priority text NOT NULL CHECK (priority IN ('High', 'Normal', 'Low')),
  color varchar(7) NOT NULL,
  icon varchar(40) NOT NULL,
  notes varchar(500) NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('Active', 'Paused', 'Completed', 'Archived')),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  CONSTRAINT amount_bounds CHECK (amount BETWEEN 1 AND 999999999999),
  FOREIGN KEY (workspace_id, linked_account_id) REFERENCES account (workspace_id, id) ,
  CHECK (target_date >= start_date)
);

CREATE TABLE savings_allocation (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  goal_id varchar(160) NOT NULL,
  account_id varchar(160) NOT NULL,
  amount bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('reserve', 'release')),
  transfer_id varchar(160),
  transfer_kind text NOT NULL DEFAULT 'transfer' CHECK (transfer_kind = 'transfer'),
  posting_date date NOT NULL CHECK (posting_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  notes varchar(500) NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, goal_id) REFERENCES savings_goal (workspace_id, id) ,
  FOREIGN KEY (workspace_id, account_id) REFERENCES account (workspace_id, id) ,
  FOREIGN KEY (workspace_id, transfer_id, transfer_kind) REFERENCES ledger_transaction (workspace_id, id, kind) ,
  UNIQUE (workspace_id, transfer_id),
  CONSTRAINT amount_bounds CHECK (amount BETWEEN 1 AND 999999999999)
);

CREATE TABLE loan (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  name varchar(80) NOT NULL,
  kind text NOT NULL,
  lender varchar(80) NOT NULL,
  principal bigint NOT NULL,
  liability_id varchar(160) NOT NULL,
  liability_kind text NOT NULL DEFAULT 'loan' CHECK (liability_kind = 'loan'),
  annual_bps integer NOT NULL CHECK (annual_bps BETWEEN 0 AND 10000),
  rate_type text NOT NULL CHECK (rate_type IN ('Fixed', 'Variable')),
  start_date date NOT NULL CHECK (start_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  months integer NOT NULL CHECK (months BETWEEN 1 AND 600),
  emi bigint NOT NULL,
  first_due date NOT NULL CHECK (first_due BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  account_id varchar(160) NOT NULL,
  processing_fee bigint NOT NULL DEFAULT 0,
  notes varchar(500) NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('Active', 'Closed', 'Archived')),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, liability_id, liability_kind) REFERENCES account (workspace_id, id, kind) ,
  FOREIGN KEY (workspace_id, account_id) REFERENCES account (workspace_id, id) ,
  UNIQUE (workspace_id, liability_id),
  CONSTRAINT principal_bounds CHECK (principal BETWEEN 1 AND 999999999999),
  CONSTRAINT emi_bounds CHECK (emi BETWEEN 1 AND 999999999999),
  CONSTRAINT processing_fee_bounds CHECK (processing_fee BETWEEN 0 AND 999999999999),
  CHECK (first_due >= start_date AND liability_id <> account_id)
);

CREATE TABLE loan_payment (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  id varchar(160) NOT NULL,
  loan_id varchar(160) NOT NULL,
  posting_date date NOT NULL CHECK (posting_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  due_date date,
  kind text NOT NULL CHECK (kind IN ('Disbursement', 'EMI', 'Prepayment', 'Fee')),
  matched_expense jsonb,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, loan_id) REFERENCES loan (workspace_id, id) ,
  UNIQUE (workspace_id, loan_id, due_date),
  CHECK ((kind = 'EMI') = (due_date IS NOT NULL)),
  CHECK (matched_expense IS NULL OR (kind <> 'Disbursement' AND jsonb_typeof(matched_expense) = 'object')),
  UNIQUE (workspace_id, id, posting_date)
);

CREATE TABLE loan_payment_leg (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  payment_id varchar(160) NOT NULL,
  transaction_id varchar(160) NOT NULL,
  posting_date date NOT NULL CHECK (posting_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  kind text NOT NULL CHECK (kind IN ('principal', 'interest', 'fee')),
  transaction_kind text NOT NULL,
  PRIMARY KEY (workspace_id, payment_id, kind),
  UNIQUE (workspace_id, transaction_id),
  FOREIGN KEY (workspace_id, payment_id, posting_date) REFERENCES loan_payment (workspace_id, id, posting_date) ,
  FOREIGN KEY (workspace_id, transaction_id, posting_date, transaction_kind) REFERENCES ledger_transaction (workspace_id, id, posting_date, kind) ,
  CHECK ((kind = 'principal' AND transaction_kind = 'transfer') OR (kind <> 'principal' AND transaction_kind = 'expense'))
);

CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES workspace(id),
  actor_id uuid REFERENCES app_user(id),
  action varchar(100) NOT NULL,
  entity_type varchar(100),
  entity_id varchar(160),
  request_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE TABLE idempotency_record (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  operation varchar(100) NOT NULL,
  key varchar(128) NOT NULL,
  fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
  status integer NOT NULL CHECK (status BETWEEN 200 AND 299),
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, operation, key)
);

CREATE TABLE migration_record (
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
  source_version integer NOT NULL CHECK (source_version BETWEEN 1 AND 3),
  record_counts jsonb NOT NULL CHECK (jsonb_typeof(record_counts) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, fingerprint)
);

CREATE INDEX session_user_idx ON session (user_id, expires_at) WHERE revoked_at IS NULL;
CREATE INDEX session_expiry_idx ON session (expires_at);
CREATE UNIQUE INDEX category_normalized_name_idx ON category (workspace_id, kind, lower(btrim(name)));
CREATE UNIQUE INDEX subcategory_normalized_name_idx ON subcategory (workspace_id, category_id, lower(btrim(name)));
CREATE UNIQUE INDEX event_category_allocation_idx ON event_allocation (workspace_id, event_id, category_id, subcategory_id) NULLS NOT DISTINCT WHERE NOT archived AND category_id IS NOT NULL;
CREATE UNIQUE INDEX event_named_allocation_idx ON event_allocation (workspace_id, event_id, lower(btrim(label))) WHERE NOT archived AND category_id IS NULL;
CREATE INDEX vendor_event_idx ON vendor (workspace_id, event_id, due_date);
CREATE INDEX contribution_event_idx ON contribution (workspace_id, event_id);
CREATE INDEX ledger_date_idx ON ledger_transaction (workspace_id, posting_date DESC, id DESC);
CREATE INDEX ledger_account_idx ON ledger_transaction (workspace_id, account_id, posting_date DESC, id DESC);
CREATE INDEX ledger_destination_idx ON ledger_transaction (workspace_id, destination_account_id, posting_date DESC, id DESC) WHERE destination_account_id IS NOT NULL;
CREATE INDEX ledger_category_idx ON ledger_transaction (workspace_id, category_id, posting_date DESC, id DESC) WHERE category_id IS NOT NULL;
CREATE INDEX ledger_event_idx ON ledger_transaction (workspace_id, event_id, posting_date DESC, id DESC) WHERE event_id IS NOT NULL;
CREATE INDEX ledger_refund_idx ON ledger_transaction (workspace_id, original_transaction_id) WHERE original_transaction_id IS NOT NULL;
CREATE UNIQUE INDEX ledger_external_id_idx ON ledger_transaction (workspace_id, account_id, external_id) WHERE source = 'statement' AND external_id IS NOT NULL;
CREATE INDEX merchant_rule_priority_idx ON merchant_rule (workspace_id, direction, priority DESC) WHERE active;
CREATE INDEX import_account_period_idx ON import_batch (workspace_id, account_id, period DESC);
CREATE UNIQUE INDEX import_active_identity_idx ON import_row (workspace_id, identity_hash) WHERE transaction_id IS NOT NULL;
CREATE UNIQUE INDEX import_active_reference_idx ON import_row (workspace_id, reference_hash) WHERE transaction_id IS NOT NULL AND reference_hash IS NOT NULL;
CREATE INDEX recurring_due_idx ON recurring_occurrence (workspace_id, due_date);
CREATE INDEX savings_account_idx ON savings_allocation (workspace_id, account_id, posting_date);
CREATE INDEX savings_goal_idx ON savings_allocation (workspace_id, goal_id, posting_date);
CREATE INDEX loan_payment_date_idx ON loan_payment (workspace_id, loan_id, posting_date);
CREATE INDEX audit_workspace_date_idx ON audit_log (workspace_id, recorded_at DESC);
CREATE INDEX audit_actor_date_idx ON audit_log (actor_id, recorded_at DESC);

CREATE FUNCTION verify_posting_dates() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM account a
    WHERE a.workspace_id = NEW.workspace_id
      AND a.id IN (NEW.account_id, NEW.destination_account_id)
      AND a.opening_date > NEW.posting_date
  ) THEN
    RAISE EXCEPTION 'Posting date precedes account opening' USING ERRCODE = '23514', CONSTRAINT = 'ledger_opening_date';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ledger_posting_dates BEFORE INSERT OR UPDATE ON ledger_transaction
FOR EACH ROW EXECUTE FUNCTION verify_posting_dates();

CREATE FUNCTION protect_account_opening() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.opening_balance, NEW.opening_date, NEW.kind) IS DISTINCT FROM
     ROW(OLD.opening_balance, OLD.opening_date, OLD.kind)
     AND EXISTS (
       SELECT 1 FROM ledger_transaction t WHERE t.workspace_id = OLD.workspace_id
          AND (t.account_id = OLD.id OR t.destination_account_id = OLD.id)
     ) THEN
    RAISE EXCEPTION 'Account openings and type are fixed after posting' USING ERRCODE = '23514', CONSTRAINT = 'account_history_opening';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER account_history_opening BEFORE UPDATE OF opening_balance, opening_date, kind ON account
FOR EACH ROW EXECUTE FUNCTION protect_account_opening();

CREATE FUNCTION verify_refund_total(scope_id uuid, expense_id varchar) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  original ledger_transaction;
BEGIN
  IF expense_id IS NULL THEN RETURN; END IF;
  -- Serialize SQL-level invariant checks even if a maintenance client omitted the application lock.
  UPDATE workspace SET revision = revision WHERE id = scope_id;
  SELECT * INTO original FROM ledger_transaction
    WHERE workspace_id = scope_id AND id = expense_id AND kind = 'expense';
  IF NOT FOUND THEN RETURN; END IF;

  IF EXISTS (
    SELECT 1 FROM ledger_transaction r
    WHERE r.workspace_id = scope_id AND r.original_transaction_id = expense_id
    HAVING SUM(r.amount_in_paise) > original.amount_in_paise
        OR MIN(r.posting_date) < original.posting_date
  ) THEN
    RAISE EXCEPTION 'Refund amount or date is inconsistent with the original expense'
      USING ERRCODE = '23514', CONSTRAINT = 'refund_original_totals';
  END IF;
END;
$$;

CREATE FUNCTION enforce_refunds() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'DELETE' THEN
    IF NEW.kind = 'refund' THEN
      PERFORM verify_refund_total(NEW.workspace_id, NEW.original_transaction_id);
    ELSIF NEW.kind = 'expense' AND TG_OP = 'UPDATE' THEN
      IF ROW(NEW.posting_date, NEW.amount_in_paise) IS DISTINCT FROM ROW(OLD.posting_date, OLD.amount_in_paise) THEN
        PERFORM verify_refund_total(NEW.workspace_id, NEW.id);
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER refund_original_totals
AFTER INSERT OR UPDATE ON ledger_transaction DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_refunds();

CREATE FUNCTION verify_loan_payment(scope_id uuid, group_id varchar) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  payment loan_payment;
  debt loan;
  principal_count integer;
  interest_count integer;
  fee_count integer;
  leg_count integer;
  payment_accounts integer;
  valid_legs boolean;
BEGIN
  SELECT * INTO payment FROM loan_payment WHERE workspace_id = scope_id AND id = group_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO debt FROM loan WHERE workspace_id = scope_id AND id = payment.loan_id;
  SELECT
    COUNT(*) FILTER (WHERE l.kind = 'principal'),
    COUNT(*) FILTER (WHERE l.kind = 'interest'),
    COUNT(*) FILTER (WHERE l.kind = 'fee'),
    COUNT(*),
    COUNT(DISTINCT a.id),
    bool_and(a.kind NOT IN ('credit', 'loan') AND
      CASE
        WHEN l.kind <> 'principal' THEN t.event_id IS NULL
        WHEN payment.kind = 'Disbursement' THEN t.account_id = debt.liability_id
        ELSE t.destination_account_id = debt.liability_id
      END)
  INTO principal_count, interest_count, fee_count, leg_count, payment_accounts, valid_legs
  FROM loan_payment_leg l
  JOIN ledger_transaction t ON t.workspace_id = l.workspace_id AND t.id = l.transaction_id
  JOIN account a ON a.workspace_id = l.workspace_id AND a.id = CASE
    WHEN l.kind = 'principal' AND payment.kind = 'Disbursement' THEN t.destination_account_id
    ELSE t.account_id
  END
  WHERE l.workspace_id = scope_id AND l.payment_id = group_id;

  IF leg_count = 0 OR payment_accounts <> 1 OR valid_legs IS DISTINCT FROM true
     OR (payment.kind IN ('Disbursement', 'Prepayment') AND (principal_count <> 1 OR interest_count <> 0))
     OR (payment.kind = 'Fee' AND (fee_count <> 1 OR principal_count <> 0 OR interest_count <> 0))
  THEN
    RAISE EXCEPTION 'Incomplete or inconsistent loan posting group'
      USING ERRCODE = '23514', CONSTRAINT = 'loan_payment_group_valid';
  END IF;
END;
$$;

CREATE FUNCTION enforce_loan_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM verify_loan_payment(NEW.workspace_id, NEW.id);
  RETURN NULL;
END;
$$;

CREATE FUNCTION enforce_loan_leg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'DELETE' THEN PERFORM verify_loan_payment(NEW.workspace_id, NEW.payment_id); END IF;
  IF TG_OP <> 'INSERT' THEN
    IF TG_OP = 'DELETE' OR ROW(OLD.workspace_id, OLD.payment_id) IS DISTINCT FROM ROW(NEW.workspace_id, NEW.payment_id) THEN
      PERFORM verify_loan_payment(OLD.workspace_id, OLD.payment_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER loan_payment_group_valid
AFTER INSERT OR UPDATE ON loan_payment DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_loan_payment();

CREATE CONSTRAINT TRIGGER loan_leg_group_valid
AFTER INSERT OR UPDATE OR DELETE ON loan_payment_leg DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_loan_leg();

CREATE FUNCTION enforce_changed_loan_transaction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  group_id varchar;
BEGIN
  SELECT payment_id INTO group_id FROM loan_payment_leg
    WHERE workspace_id = NEW.workspace_id AND transaction_id = NEW.id;
  IF FOUND THEN PERFORM verify_loan_payment(NEW.workspace_id, group_id); END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER loan_transaction_group_valid
AFTER UPDATE ON ledger_transaction DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_changed_loan_transaction();

COMMIT;
