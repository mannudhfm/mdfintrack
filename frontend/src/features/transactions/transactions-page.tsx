import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import {
  FileUp,
  MoreHorizontal,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useAppSelector, useFinancialCommand } from "@/app/store";
import { financeApi, type QueryParams } from "@/app/finance-api";
import { WorkspaceData, useWorkspaceData } from "@/app/workspace-context";
import { apiError } from "@/app/api";
import {
  ConfirmAction,
  EmptyState,
  FinanceDialog,
  PageHeader,
  SummaryCards,
  TransactionAmount,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import {
  indexById,
  summarizeLedger,
  transactionCategory,
} from "@/features/financial/calculations";
import {
  paymentMethods,
  rupeesToPaise,
  transactionLabels,
  transactionTypes,
  type Dataset,
  type EventRecord,
  type Expense,
  type Transaction,
  type TransactionFilters,
} from "@/features/financial/model";
import { dayLabel, inr, monthLabel } from "@/utils/format";
import {
  emptyFilters,
  filterTransactions,
  readTransactionFilters,
  type FilterKey,
} from "./filters";
import { TransactionDetails } from "./transaction-details";
import {
  originalExpense,
  remainingRefund,
} from "@/features/financial/calculations";
import { acceptsNewEventEntries } from "@/features/financial/event-calculations";
import type { TransactionFormRequest } from "./transaction-form";
import { downloadLocal, transactionCSV } from "@/features/planning/report-data";

const TransactionForm = lazy(() => import("./transaction-form"));
type Sort =
  | "date"
  | "merchant"
  | "amount"
  | "category"
  | "account"
  | "payment"
  | "type"
  | "description";
type RowAction = "view" | "edit" | "duplicate" | "delete";
type ChangeFilter = (key: FilterKey, value: string) => void;
const sortLabels: Record<Sort, string> = {
  date: "Date",
  merchant: "Merchant or recipient",
  description: "Description",
  category: "Category",
  account: "Account",
  payment: "Payment method",
  type: "Type",
  amount: "Amount",
};
const filterLabels: Record<FilterKey, string> = {
  search: "Search",
  month: "Month",
  from: "From",
  to: "To",
  type: "Type",
  category: "Category",
  subcategory: "Subcategory",
  account: "Account",
  payment: "Payment",
  scope: "Expense scope",
  min: "Minimum",
  max: "Maximum",
};

function FilterControls({
  filters,
  data,
  change,
  advanced,
}: {
  filters: TransactionFilters;
  data: Dataset;
  change: ChangeFilter;
  advanced?: boolean;
}) {
  function control(key: FilterKey, label: string, options: [string, string][]) {
    return (
      <label>
        {label}
        <select
          value={filters[key]}
          onChange={(event) => change(key, event.target.value)}
        >
          <option value={emptyFilters[key]}>All</option>
          {options.map(([value, title]) => (
            <option key={value} value={value}>
              {title}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const subs =
    data.categories.find(({ id }) => id === filters.category)?.subcategories ??
    [];
  if (!advanced)
    return (
      <>
        <label>
          Search transactions
          <input
            type="search"
            value={filters.search}
            onChange={(e) => change("search", e.target.value)}
            placeholder="Merchant, description, or notes"
          />
        </label>
        <label>
          Month and year
          <input
            type="month"
            value={filters.month}
            onChange={(e) => change("month", e.target.value)}
          />
        </label>
        {control(
          "type",
          "Transaction type",
          transactionTypes.map((item) => [item, transactionLabels[item]]),
        )}
      </>
    );
  return (
    <>
      <label>
        Start date
        <input
          type="date"
          value={filters.from}
          onChange={(e) => change("from", e.target.value)}
        />
      </label>
      <label>
        End date
        <input
          type="date"
          value={filters.to}
          onChange={(e) => change("to", e.target.value)}
        />
      </label>
      {control(
        "category",
        "Category",
        data.categories.map(({ id, name, type }) => [
          id,
          name + " · " + transactionLabels[type],
        ]),
      )}
      {control(
        "subcategory",
        "Subcategory",
        subs.map(({ id, name }) => [id, name]),
      )}
      {control(
        "account",
        "Account",
        data.accounts.map(({ id, name }) => [id, name]),
      )}
      {control(
        "payment",
        "Payment method",
        paymentMethods.map((item) => [item, item]),
      )}
      {control("scope", "Expense scope", [
        ["regular", "Regular expenses"],
        ["event", "Event expenses"],
      ])}
      <label>
        Minimum amount
        <input
          inputMode="decimal"
          value={filters.min}
          onChange={(e) => change("min", e.target.value)}
          placeholder="₹0"
        />
      </label>
      <label>
        Maximum amount
        <input
          inputMode="decimal"
          value={filters.max}
          onChange={(e) => change("max", e.target.value)}
          placeholder="Any amount"
        />
      </label>
    </>
  );
}

function RowMenu({
  row,
  action,
}: {
  row: Transaction;
  action: (key: RowAction, row: Transaction) => void;
}) {
  const labels: Record<RowAction, string> = {
    view: "View details",
    edit: "Edit transaction",
    duplicate: "Duplicate transaction",
    delete: "Delete transaction",
  };
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <Button
          variant="ghost"
          className="icon-button"
          aria-label={"Actions for " + row.merchant}
        >
          <MoreHorizontal size={18} />
        </Button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          className="dropdown-content"
          align="end"
          sideOffset={5}
        >
          {(Object.keys(labels) as RowAction[]).map((key) => (
            <Dropdown.Item
              className={
                "dropdown-item " + (key === "delete" ? "negative" : "")
              }
              key={key}
              onSelect={() => action(key, row)}
            >
              {labels[key]}
            </Dropdown.Item>
          ))}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function TransactionsPage() {
  const [params, setParams] = useSearchParams();
  const add = params.get("add");
  const request: TransactionFormRequest | null =
    add === "expense" || add === "transfer"
      ? {
          mode: "new",
          type: add,
          accountId: params.get("account") ?? undefined,
        }
      : null;
  return (
    <TransactionWorkspace
      key={params.toString()}
      initial={readTransactionFilters(params)}
      linked={{
        event: params.get("event"),
        batch: params.get("batch"),
        vendor: params.get("vendor"),
        contribution: params.get("contribution"),
      }}
      startForm={request}
      removeStart={() => {
        if (add) {
          const next = new URLSearchParams(params);
          next.delete("add");
          setParams(next, { replace: true });
        }
      }}
    />
  );
}

export function EventTransactions({ event }: { event: EventRecord }) {
  return (
    <TransactionWorkspace
      initial={emptyFilters}
      startForm={null}
      removeStart={() => {}}
      event={event}
    />
  );
}

function TransactionWorkspace({
  initial,
  startForm,
  removeStart,
  event,
  linked,
}: {
  initial: TransactionFilters;
  startForm: TransactionFormRequest | null;
  removeStart: () => void;
  event?: EventRecord;
  linked?: {
    event: string | null;
    batch: string | null;
    vendor: string | null;
    contribution: string | null;
  };
}) {
  const source = useAppSelector((state) => state.financial.data);
  const workspace = useWorkspaceData();
  const remote = Boolean(workspace && !event);
  const run = useFinancialCommand();
  const [filters, setFilters] = useState(initial);
  const [advanced, setAdvanced] = useState(false);
  const [filterDrawer, setFilterDrawer] = useState(false);
  const [sort, setSort] = useState<{ key: Sort; reverse: boolean }>({
    key: "date",
    reverse: true,
  });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<number>(
    source.planning.preferences.pageSize,
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [form, setForm] = useState(startForm);
  const [details, setDetails] = useState<string>();
  const [deleting, setDeleting] = useState<string[]>([]);
  const [assigning, setAssigning] = useState(false);
  const [assignment, setAssignment] = useState("");
  const [eventAssignment, setEventAssignment] = useState(false);
  const [assignExpenseId, setAssignExpenseId] = useState("");
  const [detachExpense, setDetachExpense] = useState<Expense>();
  const [retained, setRetained] = useState<Transaction[]>([]);
  const [exportIssue, setExportIssue] = useState("");
  const [download, downloadState] = financeApi.useTransactionsCsvMutation();
  const check = filterTransactions([], new Map(), filters);
  const params: QueryParams = {
    ...Object.fromEntries(
      Object.entries(filters).filter(
        ([key, value]) => value && key !== "min" && key !== "max",
      ),
    ),
    minPaise: rupeesToPaise(filters.min) ?? undefined,
    maxPaise: rupeesToPaise(filters.max) ?? undefined,
    page,
    pageSize: size,
    sort: sort.key,
    direction: sort.reverse ? "desc" : "asc",
    event: linked?.event ?? undefined,
    batch: linked?.batch ?? undefined,
    vendor: linked?.vendor ?? undefined,
    contribution: linked?.contribution ?? undefined,
  };
  const query = financeApi.useTransactionsQuery(params, {
    skip: !remote || Boolean(check.issue),
  });
  const listed = query.currentData?.data;
  const shown = listed?.items ?? [];
  const data = remote
    ? {
        ...source,
        transactions: [
          ...indexById([
            ...retained,
            ...(listed?.related ?? []),
            ...shown,
          ]).values(),
        ],
      }
    : source;
  async function exportRows() {
    setExportIssue("");
    try {
      downloadLocal(
        "md-fintrack-transactions.csv",
        remote ? await download(params).unwrap() : transactionCSV(rows),
        "text/csv;charset=utf-8",
      );
    } catch (error) {
      setExportIssue(apiError(error).message);
    }
  }
  const index = indexById(data.transactions),
    categories = indexById(data.categories),
    accounts = indexById(data.accounts);
  const scoped = data.transactions.filter((row) => {
    const expense = originalExpense(row, index);
    if (event && expense?.eventId !== event.id) return false;
    if (
      linked?.event &&
      (expense?.eventId ??
        (row.type === "income" ? row.eventId : undefined)) !== linked.event
    )
      return false;
    if (linked?.batch && row.statement?.batchId !== linked.batch) return false;
    if (linked?.vendor && expense?.vendorId !== linked.vendor) return false;
    if (
      linked?.contribution &&
      (row.type !== "income" || row.contributionId !== linked.contribution)
    )
      return false;
    return true;
  });
  const local = filterTransactions(scoped, index, filters);
  const rows = remote ? shown : local.rows;
  const issue = remote ? check.issue : local.issue;
  const summary = remote
    ? (listed?.summary ?? summarizeLedger([], index))
    : summarizeLedger(rows, index);
  const count = remote ? (listed?.pagination.total ?? 0) : rows.length;
  const getCategory = (row: Transaction) =>
    categories.get(transactionCategory(row, index)?.categoryId ?? "");
  const getAccount = (id: string) => accounts.get(id)?.name ?? "—";
  const getAccounts = (row: Transaction) =>
    getAccount(row.accountId) +
    (row.type === "transfer"
      ? " → " + getAccount(row.destinationAccountId)
      : "");
  const sortValue = (row: Transaction, key: Sort) =>
    key === "amount"
      ? row.amountInPaise
      : key === "category"
        ? (getCategory(row)?.name ?? "")
        : key === "account"
          ? getAccount(row.accountId)
          : key === "payment"
            ? row.paymentMethod
            : row[key];
  const sorted = [...rows].sort((a, b) => {
    const first = sortValue(a, sort.key),
      second = sortValue(b, sort.key);
    const comparison =
      typeof first === "number"
        ? first - Number(second)
        : first.localeCompare(String(second));
    return (
      comparison * (sort.reverse ? -1 : 1) ||
      b.createdAt.localeCompare(a.createdAt) ||
      a.id.localeCompare(b.id)
    );
  });
  const pages = Math.max(1, Math.ceil(count / size)),
    current = Math.min(page, pages);
  const visible = remote
    ? shown
    : sorted.slice((current - 1) * size, current * size);
  useEffect(() => {
    if (remote && listed && page > pages) setPage(pages);
  }, [remote, listed, page, pages]);
  const allVisible =
    visible.length > 0 && visible.every(({ id }) => selected.includes(id));
  const active = (Object.keys(emptyFilters) as FilterKey[]).filter(
    (key) => filters[key] !== emptyFilters[key],
  );
  const hasLinkedFilters = Boolean(
    linked && Object.values(linked).some(Boolean),
  );
  const emptyLedger = remote
    ? active.length === 0 && !hasLinkedFilters
    : data.transactions.length === 0;
  const selectedRows = selected
    .map((id) => index.get(id))
    .filter((row) => row !== undefined);
  const uniformType = selectedRows.every(
    (row) => row.type === selectedRows[0]?.type,
  )
    ? selectedRows[0]?.type
    : undefined;
  const compatible = data.categories.filter(
    ({ archived, type }) => !archived && uniformType === type,
  );
  const selectedForDelete = new Set(deleting);
  const unresolved = data.transactions.filter(
    (row) =>
      row.type === "refund" &&
      selectedForDelete.has(row.originalTransactionId) &&
      !selectedForDelete.has(row.id),
  );
  const linkedInSelection = data.transactions.some(
    (row) =>
      row.type === "refund" &&
      selectedForDelete.has(row.originalTransactionId) &&
      selectedForDelete.has(row.id),
  );
  const opened = details && index.get(details);
  const change: ChangeFilter = (key, value) => {
    setFilters((state) => ({
      ...state,
      [key]: value,
      ...(key === "category" ? { subcategory: "" } : {}),
      ...(key === "month" ? { from: "", to: "" } : {}),
      ...((key === "from" || key === "to") && value ? { month: "" } : {}),
    }));
    setPage(1);
    setSelected([]);
    setRetained([]);
  };
  const clear = () => {
    setFilters(emptyFilters);
    setSelected([]);
    setRetained([]);
    setPage(1);
  };
  function action(key: RowAction, row: Transaction) {
    if (key === "view") setDetails(row.id);
    else if (key === "delete") {
      setDetails(undefined);
      setDeleting([row.id]);
    } else {
      setDetails(undefined);
      setForm({ mode: key, row });
    }
  }
  const remember = () => {
    if (remote)
      setRetained((old) => [
        ...indexById([...old, ...data.transactions]).values(),
      ]);
  };
  const select = (id: string) => {
    remember();
    setSelected((items) =>
      items.includes(id) ? items.filter((item) => item !== id) : [...items, id],
    );
  };
  const selectVisible = () => {
    remember();
    setSelected((items) =>
      allVisible
        ? items.filter((id) => !visible.some((row) => row.id === id))
        : [...new Set([...items, ...visible.map(({ id }) => id)])],
    );
  };
  const sortBy = (key: Sort) => {
    setSort((value) => ({
      key,
      reverse:
        key === value.key ? !value.reverse : key === "date" || key === "amount",
    }));
    setPage(1);
  };
  const scope =
    filters.from || filters.to
      ? (filters.from || "Any start") + " to " + (filters.to || "Any end")
      : filters.month && !issue
        ? monthLabel(filters.month)
        : "All dates";
  const labelFilter = (key: FilterKey) =>
    key === "category"
      ? categories.get(filters.category)?.name
      : key === "account"
        ? accounts.get(filters.account)?.name
        : key === "subcategory"
          ? categories
              .get(filters.category)
              ?.subcategories.find(({ id }) => id === filters.subcategory)?.name
          : filters[key];
  const cell = (children: ReactNode) => children || "—";

  return (
    <WorkspaceData.Provider
      value={workspace ? { ...workspace, dataset: data } : undefined}
    >
      <div className="finance-page">
        {event ? (
          <div className="panel finance-actions">
            {acceptsNewEventEntries(event) && (
              <>
                <Button
                  variant="primary"
                  onClick={() => setForm({ mode: "new", eventId: event.id })}
                >
                  <Plus size={17} /> Add expense
                </Button>
                <Button
                  onClick={() => {
                    setAssignExpenseId("");
                    setEventAssignment(true);
                  }}
                >
                  Assign existing expense
                </Button>
              </>
            )}
            <Button
              onClick={() =>
                setForm({ mode: "new", type: "refund", eventId: event.id })
              }
            >
              Record refund
            </Button>
          </div>
        ) : (
          <PageHeader
            title="All Transactions"
            description="Find, review, and manage the income, expenses, and account movements in your ledger."
          >
            <Button
              onClick={() => void exportRows()}
              disabled={!count || downloadState.isLoading}
            >
              Export CSV
            </Button>
            <Button variant="primary" onClick={() => setForm({ mode: "new" })}>
              <Plus size={17} /> Add transaction
            </Button>
            <Button asChild>
              <Link to="/import">
                <FileUp size={16} /> Import statement
              </Link>
            </Button>
          </PageHeader>
        )}
        {exportIssue && (
          <p role="alert" className="negative">
            {exportIssue}
          </p>
        )}
        {remote && query.isError && (
          <p role="alert">
            {apiError(query.error).message}{" "}
            <Button onClick={() => void query.refetch()}>Retry</Button>
          </p>
        )}
        {remote && query.isFetching && (
          <p role="status">Loading transactions…</p>
        )}
        {hasLinkedFilters && (
          <p className="empty-text">
            Showing linked transactions.{" "}
            <Link to="/transactions" className="text-button">
              View all transactions
            </Link>
          </p>
        )}
        <p className="empty-text" aria-live="polite">
          Summary for {scope}
          {active.some((key) => !["month", "from", "to"].includes(key))
            ? " · filtered transactions"
            : ""}
        </p>
        <SummaryCards
          items={[
            {
              label: "Total income",
              value: inr(summary.income),
              tone: "positive",
            },
            {
              label: "Total expenses",
              value: inr(summary.expenses),
              tone: "negative",
            },
            { label: "Net cash flow", value: inr(summary.surplus) },
            { label: "Transaction count", value: count },
          ]}
        />
        <section
          className="panel finance-transaction-filters"
          aria-label="Transaction filters"
        >
          <div className="finance-filter-fields transaction-filter-desktop">
            <FilterControls filters={filters} data={data} change={change} />
          </div>
          <div className="finance-actions">
            <Button
              className="transaction-filter-desktop"
              aria-expanded={advanced}
              onClick={() => setAdvanced(!advanced)}
            >
              <SlidersHorizontal size={16} />{" "}
              {advanced ? "Hide advanced filters" : "Advanced filters"}
            </Button>
            <Button
              className="transaction-filter-mobile"
              onClick={() => setFilterDrawer(true)}
            >
              <SlidersHorizontal size={16} /> Filters
              {active.length ? " (" + active.length + ")" : ""}
            </Button>
            {active.length > 0 && (
              <Button variant="ghost" onClick={clear}>
                Clear all filters
              </Button>
            )}
          </div>
          {advanced && (
            <div className="finance-filter-fields transaction-filter-desktop">
              <FilterControls
                filters={filters}
                data={data}
                change={change}
                advanced
              />
            </div>
          )}
          {active.length > 0 && (
            <div className="finance-actions">
              {active.map((key) => (
                <button
                  type="button"
                  className="finance-tag filter-chip"
                  key={key}
                  aria-label={"Remove " + filterLabels[key] + " filter"}
                  onClick={() => change(key, emptyFilters[key])}
                >
                  {filterLabels[key]} · {labelFilter(key) ?? filters[key]}{" "}
                  <X size={13} />
                </button>
              ))}
            </div>
          )}
          {issue && (
            <p className="negative" role="alert">
              {issue}
            </p>
          )}
        </section>
        {selectedRows.length > 0 && (
          <div
            className="panel finance-actions"
            aria-label="Selected transactions"
          >
            <strong>{selectedRows.length} selected</strong>
            <Button
              disabled={!compatible.length}
              onClick={() => {
                setAssignment("");
                setAssigning(true);
              }}
            >
              Assign category
            </Button>
            <Button
              className="negative"
              onClick={() => setDeleting(selectedRows.map(({ id }) => id))}
            >
              Delete selected
            </Button>
            <Button variant="ghost" onClick={() => setSelected([])}>
              Clear selection
            </Button>
            {!compatible.length && (
              <p className="empty-text">
                Select only income or only expense entries to assign a category.
              </p>
            )}
          </div>
        )}
        {count === 0 ? (
          (!remote || listed) && (
            <section className="panel">
              <EmptyState
                title={
                  emptyLedger
                    ? "No transactions yet"
                    : filters.month && active.length === 1
                      ? "No transactions for this month"
                      : "No matching transactions"
                }
                description={
                  emptyLedger
                    ? "Add a transaction to start your ledger."
                    : "Change the filters to see more transactions."
                }
              >
                {emptyLedger ? (
                  <Button
                    variant="primary"
                    onClick={() => setForm({ mode: "new" })}
                  >
                    Add your first transaction
                  </Button>
                ) : (
                  <Button onClick={clear}>Clear filters</Button>
                )}
              </EmptyState>
            </section>
          )
        ) : (
          <section
            className="panel transaction-results"
            aria-label="Transaction results"
          >
            <div className="transaction-card-tools finance-actions">
              <label className="finance-check">
                <input
                  type="checkbox"
                  aria-label="Select all visible transactions"
                  checked={allVisible}
                  onChange={selectVisible}
                />{" "}
                Select visible
              </label>
              <label>
                Sort transactions
                <select
                  value={sort.key + ":" + sort.reverse}
                  onChange={(e) => {
                    const [key, reverse] = e.target.value.split(":");
                    setSort({ key: key as Sort, reverse: reverse === "true" });
                    setPage(1);
                  }}
                >
                  {(Object.keys(sortLabels) as Sort[]).flatMap((key) =>
                    [true, false].map((reverse) => (
                      <option
                        key={key + String(reverse)}
                        value={key + ":" + reverse}
                      >
                        {sortLabels[key]} ·{" "}
                        {reverse ? "Descending" : "Ascending"}
                      </option>
                    )),
                  )}
                </select>
              </label>
            </div>
            <div className="transaction-table-wrap">
              <table className="transaction-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all visible transactions"
                        checked={allVisible}
                        onChange={selectVisible}
                      />
                    </th>
                    {(Object.keys(sortLabels) as Sort[]).map((key) => (
                      <th
                        key={key}
                        scope="col"
                        aria-sort={
                          sort.key === key
                            ? sort.reverse
                              ? "descending"
                              : "ascending"
                            : undefined
                        }
                      >
                        <button type="button" onClick={() => sortBy(key)}>
                          {sortLabels[key]}
                          {sort.key === key ? (sort.reverse ? " ↓" : " ↑") : ""}
                        </button>
                      </th>
                    ))}
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.id} data-selected={selected.includes(row.id)}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={"Select " + row.merchant}
                          checked={selected.includes(row.id)}
                          onChange={() => select(row.id)}
                        />
                      </td>
                      <td className="transaction-date">{dayLabel(row.date)}</td>
                      <td>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => action("view", row)}
                        >
                          {row.merchant}
                        </button>
                      </td>
                      <td>{cell(row.description)}</td>
                      <td>{cell(getCategory(row)?.name)}</td>
                      <td>{getAccounts(row)}</td>
                      <td>{row.paymentMethod}</td>
                      <td>
                        <span className="finance-tag">
                          {transactionLabels[row.type]}
                        </span>
                      </td>
                      <td>
                        <TransactionAmount row={row} />
                      </td>
                      <td>
                        <RowMenu row={row} action={action} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="transaction-cards">
              {visible.map((row) => (
                <article
                  className="transaction-mobile-card"
                  key={row.id}
                  data-selected={selected.includes(row.id)}
                >
                  <div className="finance-inline">
                    <input
                      type="checkbox"
                      aria-label={"Select " + row.merchant}
                      checked={selected.includes(row.id)}
                      onChange={() => select(row.id)}
                    />
                    <button
                      type="button"
                      className="text-button finance-grow"
                      onClick={() => action("view", row)}
                    >
                      {row.merchant}
                    </button>
                    <RowMenu row={row} action={action} />
                  </div>
                  <div className="finance-inline">
                    <span className="finance-tag">
                      {transactionLabels[row.type]}
                    </span>
                    <TransactionAmount row={row} />
                  </div>
                  <p>
                    {dayLabel(row.date)} ·{" "}
                    {getCategory(row)?.name ?? "No category"}
                  </p>
                  <p>
                    {getAccounts(row)} · {row.paymentMethod}
                  </p>
                  {row.description && <p>{row.description}</p>}
                </article>
              ))}
            </div>
            <div className="transaction-pagination finance-actions">
              <span>
                Showing {(current - 1) * size + 1}–
                {Math.min(current * size, count)} of {count}
              </span>
              <label>
                Per page
                <select
                  value={size}
                  onChange={(e) => {
                    setSize(Number(e.target.value));
                    setPage(1);
                  }}
                >
                  {[10, 20, 50].map((pageSize) => (
                    <option key={pageSize}>{pageSize}</option>
                  ))}
                </select>
              </label>
              <Button
                disabled={current <= 1}
                onClick={() => setPage(current - 1)}
              >
                Previous
              </Button>
              <span>
                {current} / {pages}
              </span>
              <Button
                disabled={current >= pages}
                onClick={() => setPage(current + 1)}
              >
                Next
              </Button>
            </div>
          </section>
        )}
        {filterDrawer && (
          <FinanceDialog
            drawer
            title="Transaction filters"
            description="Refine the current results."
            onClose={() => setFilterDrawer(false)}
          >
            <div className="finance-filter-fields">
              <FilterControls filters={filters} data={data} change={change} />
              <FilterControls
                filters={filters}
                data={data}
                change={change}
                advanced
              />
            </div>
            {issue && (
              <p className="negative" role="alert">
                {issue}
              </p>
            )}
            <div className="finance-actions">
              <Button onClick={clear}>Clear filters</Button>
              <Button variant="primary" onClick={() => setFilterDrawer(false)}>
                Show results
              </Button>
            </div>
          </FinanceDialog>
        )}
        {opened && (
          <TransactionDetails
            row={opened}
            onClose={() => setDetails(undefined)}
            onEdit={() => action("edit", opened)}
            onDelete={() => action("delete", opened)}
            onRefund={
              opened.type === "expense" &&
              remainingRefund(opened, data.transactions) > 0
                ? () => {
                    setDetails(undefined);
                    setForm({
                      mode: "new",
                      type: "refund",
                      originalTransactionId: opened.id,
                      merchant: opened.merchant,
                      accountId: opened.accountId,
                      eventId: opened.eventId,
                    });
                  }
                : undefined
            }
            onDetach={
              event && opened.type === "expense"
                ? () => {
                    setDetails(undefined);
                    setDetachExpense(opened);
                  }
                : undefined
            }
          />
        )}
        {form && (
          <Suspense fallback={<p role="status">Loading transaction form…</p>}>
            <TransactionForm
              request={form}
              onClose={() => {
                setForm(null);
                removeStart();
              }}
            />
          </Suspense>
        )}
        {deleting.length > 0 &&
          (unresolved.length > 0 ? (
            <FinanceDialog
              title="Resolve linked refunds"
              description="Select the original expense and its linked refunds together, or resolve the refunds first."
              onClose={() => setDeleting([])}
            >
              <ul className="finance-history">
                {unresolved.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setDeleting([]);
                        setDetails(row.id);
                      }}
                    >
                      {row.merchant} · {dayLabel(row.date)}
                    </button>
                    <TransactionAmount row={row} />
                  </li>
                ))}
              </ul>
              <div className="dialog-actions">
                <Button onClick={() => setDeleting([])}>
                  Back to transactions
                </Button>
              </div>
            </FinanceDialog>
          ) : (
            <ConfirmAction
              title={
                "Delete " +
                deleting.length +
                (deleting.length === 1 ? " transaction?" : " transactions?")
              }
              description={
                linkedInSelection
                  ? "The selected transactions include an original expense and its linked refunds. All selected records will be removed."
                  : "The selected records will be removed and all affected balances and totals recalculated."
              }
              label="Confirm deletion"
              onClose={() => setDeleting([])}
              onConfirm={async () => {
                const saving = run({
                  kind: "delete-transactions",
                  ids: deleting,
                });
                const error = saving instanceof Promise ? await saving : saving;
                if (!error) {
                  setSelected((ids) =>
                    ids.filter((id) => !selectedForDelete.has(id)),
                  );
                  setDeleting([]);
                }
              }}
            />
          ))}
        {assigning && (
          <FinanceDialog
            title="Assign category"
            description="Reassign the selected transactions to a compatible active category."
            onClose={() => setAssigning(false)}
          >
            <form
              className="finance-form"
              onSubmit={async (event) => {
                event.preventDefault();
                if (
                  !(await run({
                    kind: "assign-category",
                    ids: selectedRows.map(({ id }) => id),
                    categoryId: assignment,
                  }))
                ) {
                  setAssigning(false);
                  setSelected([]);
                }
              }}
            >
              <label>
                New category
                <select
                  required
                  value={assignment}
                  onChange={(e) => setAssignment(e.target.value)}
                >
                  <option value="">Choose a category</option>
                  {compatible.map(({ id, name }) => (
                    <option value={id} key={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="dialog-actions">
                <Button onClick={() => setAssigning(false)}>Cancel</Button>
                <Button variant="primary" type="submit">
                  Apply category
                </Button>
              </div>
            </form>
          </FinanceDialog>
        )}
        {event && eventAssignment && (
          <FinanceDialog
            title="Assign existing expense"
            description="Move a regular ledger expense and its refunds into this event."
            onClose={() => setEventAssignment(false)}
          >
            <form
              className="finance-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  !(await run({
                    kind: "assign-event",
                    transactionId: assignExpenseId,
                    eventId: event.id,
                    updatedAt: new Date().toISOString(),
                  }))
                )
                  setEventAssignment(false);
              }}
            >
              <label>
                Existing expense
                <select
                  required
                  value={assignExpenseId}
                  onChange={(e) => setAssignExpenseId(e.target.value)}
                >
                  <option value="">Choose an expense</option>
                  {data.transactions
                    .filter((row) => row.type === "expense" && !row.eventId)
                    .slice()
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .map((row) => (
                      <option key={row.id} value={row.id}>
                        {dayLabel(row.date)} · {row.merchant} ·{" "}
                        {inr(row.amountInPaise)}
                      </option>
                    ))}
                </select>
              </label>
              <div className="dialog-actions">
                <Button type="submit" variant="primary">
                  Assign to event
                </Button>
              </div>
            </form>
          </FinanceDialog>
        )}
        {detachExpense && (
          <ConfirmAction
            title="Remove event association?"
            description="The expense and linked refunds will return to regular spending. Any vendor or allocation link will be removed. Account balances stay the same."
            label="Remove association"
            onClose={() => setDetachExpense(undefined)}
            onConfirm={async () => {
              if (
                !(await run({
                  kind: "assign-event",
                  transactionId: detachExpense.id,
                  detachLinks: true,
                  updatedAt: new Date().toISOString(),
                }))
              )
                setDetachExpense(undefined);
            }}
          />
        )}
      </div>
    </WorkspaceData.Provider>
  );
}
