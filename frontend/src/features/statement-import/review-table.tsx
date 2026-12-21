import { pdfSourceLabel } from "./source-location";
import { PdfSourceLink } from "./pdf-source-link";
import { useMemo, useState, type FormEvent } from "react";
import { useAppSelector } from "@/app/store";
import { createCategorizer, suggestionSources } from "./categorization";
import { statementAccountLabel } from "./destination-account";
import type { ExtractionSummary } from "./upload-contract";
import { statementMerchant } from "./merchant-normalization";
import {
  EmptyState,
  FinanceDialog,
  SummaryCards,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import { acceptsNewEventEntries } from "@/features/financial/event-calculations";
import {
  CONTRIBUTION_CATEGORY,
  UNCATEGORIZED,
  transactionLabels,
  type Dataset,
  type TransactionType,
} from "@/features/financial/model";
import { TransactionDetails } from "@/features/transactions/transaction-details";
import { dayLabel, inr } from "@/utils/format";
import {
  allowedStatementTypes,
  duplicateChecker,
  duplicateStatus,
  postingAccountIssue,
  rowIssue,
  type Duplicate,
  type ReviewRow,
  type StatementContext,
} from "./import-review";

function reviewCounts(
  rows: ReviewRow[],
  context: StatementContext,
  data: Dataset,
) {
  const { check } = duplicateChecker(context, data, rows);
  const duplicates = new Map(rows.map((row) => [row.rowId, check(row)]));
  const count = (status: Duplicate["status"]) =>
    [...duplicates.values()].filter((item) => item.status === status).length;
  return {
    duplicates,
    confirmed: count("Confirmed"),
    possible: count("Possible"),
    debit: rows.reduce(
      (sum, item) => sum + (item.direction === "debit" ? item.amount : 0),
      0,
    ),
    credit: rows.reduce(
      (sum, item) => sum + (item.direction === "credit" ? item.amount : 0),
      0,
    ),
    selected: rows.filter(({ selected }) => selected).length,
    uncategorized: rows.filter(
      (row) =>
        row.classStatus === "Uncategorized" ||
        ((row.type === "expense" || row.type === "income") &&
          (!row.categoryId || row.categoryId === UNCATEGORIZED)),
    ).length,
  };
}

function ReviewEditor({
  row,
  rows,
  context,
  data,
  onSave,
  onClose,
  onChangeDestination,
}: {
  row: ReviewRow;
  rows: ReviewRow[];
  context: StatementContext;
  data: Dataset;
  onSave: (row: ReviewRow) => void;
  onClose: () => void;
  onChangeDestination?: () => void;
}) {
  const [draft, setDraft] = useState(row);
  const [learn, setLearn] = useState(Boolean(row.rememberMerchant));
  const [issue, setIssue] = useState("");
  const accounts = data.accounts.filter(
    ({ archived, type }) => !archived && type !== "loan",
  );
  const postingAccount = data.accounts.find(({ id }) => id === draft.accountId);
  const accountIssue = postingAccountIssue(postingAccount, draft.date);
  const categories = data.categories.filter(
    (item) =>
      !item.archived &&
      draft.type === item.type &&
      item.id !== CONTRIBUTION_CATEGORY,
  );
  const activeEvents = data.events.filter(acceptsNewEventEntries);
  const dup = duplicateStatus(
    draft,
    context,
    data,
    rows.map((item) => (item === row ? draft : item)),
  );
  const update = (change: Partial<ReviewRow>) => {
    setDraft((value) => ({ ...value, ...change }));
    setIssue("");
  };
  const identity = statementMerchant(row);
  const canLearn =
    !identity.personalAddress &&
    Boolean(identity.key) &&
    identity.key.length <= 80;
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next: ReviewRow = {
      ...draft,
      classStatus: "Reviewed",
      suggestion: {
        merchant: identity.name || draft.merchant,
        source: "User selection",
        reason: "You reviewed this transaction.",
        reliability: "High",
        reviewRequired: false,
      },
      selected:
        dup.status === "Unique" ||
        (dup.status === "Possible" && draft.keepSeparate),
    };
    const error = rowIssue(next, data);
    if (error) {
      setIssue(error === accountIssue ? "" : error);
      return;
    }
    onSave({
      ...next,
      rememberMerchant: Boolean(
        next.selected &&
        learn &&
        canLearn &&
        (next.type === "expense" || next.type === "income"),
      ),
    });
  }
  return (
    <FinanceDialog
      drawer
      title={"Review " + row.merchant}
      description={
        row.description + " · " + inr(row.amount) + " " + row.direction
      }
      onClose={onClose}
    >
      <form className="finance-form" onSubmit={save}>
        <div className="finance-fields">
          <label>
            Merchant
            <input
              required
              maxLength={80}
              value={draft.merchant}
              onChange={(e) => update({ merchant: e.target.value })}
            />
          </label>
          <label>
            Posting date
            <input
              type="date"
              value={draft.date}
              readOnly={Boolean(context.previewId)}
              required
              onChange={(e) => update({ date: e.target.value })}
            />
          </label>
          <label>
            Transaction type
            <select
              value={draft.type}
              onChange={(e) =>
                update({
                  type: e.target.value as ReviewRow["type"],
                  categoryId: "",
                  subcategoryId: "",
                  eventId: "",
                  keepSeparate: false,
                })
              }
            >
              <option value="">Choose a type</option>
              {allowedStatementTypes(row).map((type) => (
                <option value={type} key={type}>
                  {transactionLabels[type]}
                </option>
              ))}
            </select>
          </label>
          {context.previewId ? (
            <div className="statement-posting-account">
              <dl>
                <dt>Posting account</dt>
                <dd>
                  {postingAccount
                    ? statementAccountLabel(postingAccount)
                    : "Unavailable account"}
                </dd>
              </dl>
              {onChangeDestination && (
                <>
                  <Button
                    onClick={onChangeDestination}
                    aria-describedby="statement-destination-scope"
                  >
                    Change PDF destination
                  </Button>
                  <small id="statement-destination-scope">
                    Applies to the whole statement.
                  </small>
                </>
              )}
            </div>
          ) : (
            <label>
              Posting account
              <select
                value={draft.accountId}
                aria-describedby={
                  accountIssue ? "statement-posting-account-issue" : undefined
                }
                onChange={(e) =>
                  update({ accountId: e.target.value, keepSeparate: false })
                }
              >
                {!accounts.some(({ id }) => id === draft.accountId) && (
                  <option value={draft.accountId}>Unavailable account</option>
                )}
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {statementAccountLabel(account)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(draft.type === "expense" || draft.type === "income") && (
            <>
              <label>
                Category
                <select
                  value={draft.categoryId}
                  onChange={(e) =>
                    update({ categoryId: e.target.value, subcategoryId: "" })
                  }
                >
                  <option value="">Choose category</option>
                  {categories.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Subcategory
                <select
                  value={draft.subcategoryId}
                  onChange={(e) => update({ subcategoryId: e.target.value })}
                >
                  <option value="">None</option>
                  {categories
                    .find(({ id }) => id === draft.categoryId)
                    ?.subcategories.filter(({ archived }) => !archived)
                    .map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                </select>
              </label>
            </>
          )}
          {draft.type === "expense" && (
            <label>
              Event
              <select
                value={draft.eventId}
                onChange={(e) => update({ eventId: e.target.value })}
              >
                <option value="">Regular expense</option>
                {activeEvents.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {draft.type === "transfer" && (
            <label>
              {row.direction === "debit"
                ? "Destination account"
                : "Source account"}
              <select
                value={draft.counterpartId}
                onChange={(e) =>
                  update({ counterpartId: e.target.value, keepSeparate: false })
                }
              >
                <option value="">Choose other account</option>
                {accounts
                  .filter(({ id }) => id !== draft.accountId)
                  .map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {draft.type === "refund" && (
            <label>
              Original expense
              <select
                value={draft.originalId}
                onChange={(e) => update({ originalId: e.target.value })}
              >
                <option value="">Choose expense</option>
                {data.transactions
                  .filter(
                    ({ type, date }) =>
                      type === "expense" && date <= draft.date,
                  )
                  .map((tx) => (
                    <option key={tx.id} value={tx.id}>
                      {dayLabel(tx.date)} · {tx.merchant} ·{" "}
                      {inr(tx.amountInPaise)}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </div>
        {dup.explanation && <p className="warning">{dup.explanation}</p>}
        {dup.status === "Possible" && (
          <label className="phase3-check">
            <input
              type="checkbox"
              checked={draft.keepSeparate}
              onChange={(e) => update({ keepSeparate: e.target.checked })}
            />{" "}
            I verified this is a separate transaction
          </label>
        )}
        {(draft.type === "expense" || draft.type === "income") &&
          draft.categoryId &&
          canLearn && (
            <div>
              <label className="phase3-check">
                <input
                  type="checkbox"
                  checked={learn}
                  aria-describedby="remember-merchant-help"
                  onChange={(e) => setLearn(e.target.checked)}
                />{" "}
                Always categorize matching transactions this way
              </label>
              <small id="remember-merchant-help">
                The preference is saved when this row is posted.
              </small>
            </div>
          )}
        {accountIssue && (
          <div className="statement-account-warning">
            <p
              role="alert"
              className="negative"
              id="statement-posting-account-issue"
            >
              {accountIssue} Use the matching account whose opening balance date
              is on or before the posting date.
            </p>
          </div>
        )}
        {issue && (
          <p role="alert" className="negative">
            {issue}
          </p>
        )}
        <div className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="ghost"
            onClick={() =>
              onSave({
                ...draft,
                classStatus: "Needs review",
                selected: false,
                rememberMerchant: false,
              })
            }
          >
            Mark as needs review
          </Button>
          <Button variant="primary" type="submit">
            Save correction
          </Button>
        </div>
      </form>
    </FinanceDialog>
  );
}

export function ReviewTable({
  rows,
  context,
  onChange,
  onChangeDestination,
  pdfFile,
  summary,
}: {
  rows: ReviewRow[];
  context: StatementContext;
  onChange: (rows: ReviewRow[]) => void;
  onChangeDestination?: () => void;
  pdfFile?: File | string;
  summary?: ExtractionSummary;
}) {
  const data = useAppSelector((state) => state.financial.data);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("date");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<ReviewRow>();
  const [raw, setRaw] = useState<ReviewRow>();
  const [matchId, setMatchId] = useState<string>();
  const [bulk, setBulk] = useState<"category" | "event" | "rules">();
  const [bulkValue, setBulkValue] = useState("");
  const [bulkScope, setBulkScope] = useState<
    "selected" | "filtered" | ReviewRow
  >("selected");
  const [bulkMovement, setBulkMovement] = useState<"expense" | "income">(
    "expense",
  );
  const [bulkSubcategory, setBulkSubcategory] = useState("");
  const [replaceChoices, setReplaceChoices] = useState(false);
  const [sourceFilter, setSourceFilter] = useState("");
  const [movementFilter, setMovementFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [pageSize, setPageSize] = useState(25);
  const counts = useMemo(
    () => reviewCounts(rows, context, data),
    [rows, context, data],
  );
  const categorize = useMemo(() => createCategorizer(data), [data]);
  const duplicate = (row: ReviewRow): Duplicate =>
    counts.duplicates.get(row.rowId) ?? { status: "Unique" };
  const issue = (row: ReviewRow) =>
    (row.excluded ? "Excluded" : "") ||
    rowIssue(row, data) ||
    (duplicate(row).status === "Confirmed"
      ? "Confirmed duplicate"
      : duplicate(row).status === "Possible" && !row.keepSeparate
        ? "Review possible duplicate"
        : "");
  const filtered = rows
    .filter(
      (row) =>
        (row.description + " " + row.merchant + " " + (row.reference ?? ""))
          .toLowerCase()
          .includes(search.trim().toLowerCase()) &&
        (!sourceFilter || row.suggestion?.source === sourceFilter) &&
        (!movementFilter ||
          row.type === movementFilter ||
          (!row.type && row.direction === movementFilter)) &&
        (!categoryFilter || row.categoryId === categoryFilter) &&
        (!fromDate || row.date >= fromDate) &&
        (!toDate || row.date <= toDate) &&
        (!filter ||
          (filter === "ready" && !issue(row)) ||
          (filter === "review" &&
            !row.excluded &&
            duplicate(row).status !== "Confirmed" &&
            Boolean(issue(row))) ||
          (filter === "excluded" &&
            (row.excluded || duplicate(row).status === "Confirmed")) ||
          (filter === "duplicates" && duplicate(row).status !== "Unique") ||
          (filter === "special" &&
            (row.type === "transfer" ||
              row.type === "refund" ||
              !allowedStatementTypes(row).length ||
              !row.type)) ||
          (filter === "uncertain" &&
            (row.corrected ||
              Boolean(row.warnings?.length) ||
              row.suggestion?.reliability === "Uncertain")) ||
          (filter === "uncategorized" &&
            (row.classStatus === "Uncategorized" ||
              (!row.categoryId &&
                row.type !== "transfer" &&
                row.type !== "refund"))) ||
          duplicate(row).status === filter),
    )
    .sort((a, b) =>
      sort === "amount"
        ? b.amount - a.amount
        : sort === "merchant"
          ? a.merchant.localeCompare(b.merchant)
          : a.date.localeCompare(b.date),
    );
  const destination = data.accounts.find(({ id }) => id === context.accountId);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pageCount);
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize);
  const selected = rows.filter(({ selected }) => selected);
  const applicable =
    bulk === "rules"
      ? new Map(
          selected.map((row) => [row.rowId, categorize(row, row.accountId)]),
        )
      : undefined;
  const merchantOrigin = typeof bulkScope === "object" ? bulkScope : undefined;
  const merchantKey = merchantOrigin && statementMerchant(merchantOrigin).key;
  const bulkType =
    bulk === "category" && bulkScope !== "selected"
      ? bulkMovement
      : selected[0]?.type;
  const categoryTargets =
    bulk !== "category"
      ? []
      : (bulkScope === "selected"
          ? selected
          : merchantOrigin
            ? rows
            : filtered
        ).filter(
          (row) =>
            !row.excluded &&
            duplicate(row).status === "Unique" &&
            Boolean(
              bulkType && allowedStatementTypes(row).includes(bulkType),
            ) &&
            row.type === bulkType &&
            (!merchantOrigin ||
              (row !== merchantOrigin &&
                row.direction === merchantOrigin.direction &&
                row.accountId === merchantOrigin.accountId &&
                Boolean(merchantKey) &&
                statementMerchant(row).key === merchantKey &&
                !statementMerchant(row).personalAddress)),
        );
  const overrides = (bulk === "category" ? categoryTargets : selected).filter(
    (row) => row.classStatus === "Reviewed",
  ).length;
  const categoryChanges = categoryTargets.filter(
    (row) => row.classStatus !== "Reviewed" || replaceChoices,
  );
  const ruleChanges = selected.filter((row) => {
    const suggestion = applicable?.get(row.rowId);
    return (
      suggestion?.source === "User merchant rule" &&
      suggestion.type === row.type &&
      !suggestion.reviewRequired &&
      (row.classStatus !== "Reviewed" || replaceChoices)
    );
  });
  const eligible = visible.filter((row) => !issue(row));
  const allEligible = rows.filter((row) => !issue(row));
  const allSelected =
    eligible.length > 0 && eligible.every(({ selected }) => selected);
  const match = data.transactions.find(({ id }) => id === matchId);
  const selectedType = selected[0]?.type;
  const sameType = selected.every(({ type }) => type === selectedType);
  const bulkCategories = data.categories.filter(
    ({ type, archived, id }) =>
      type === bulkType && !archived && id !== CONTRIBUTION_CATEGORY,
  );
  const bulkSubcategories =
    bulkCategories
      .find(({ id }) => id === bulkValue)
      ?.subcategories.filter(({ archived }) => !archived) ?? [];
  function patch(row: ReviewRow, next: Partial<ReviewRow>) {
    onChange(rows.map((item) => (item === row ? { ...item, ...next } : item)));
  }
  function selectVisible() {
    const ids = new Set(eligible.map(({ rowId }) => rowId));
    onChange(
      rows.map((row) =>
        ids.has(row.rowId) ? { ...row, selected: !allSelected } : row,
      ),
    );
  }
  function classifyRow(
    row: ReviewRow,
    type: ReviewRow["type"],
    categoryId: string,
    subcategoryId: string,
    reason: string,
  ): ReviewRow {
    const next: ReviewRow = {
      ...row,
      type,
      categoryId,
      subcategoryId,
      classStatus: "Reviewed",
      rememberMerchant: false,
      suggestion: {
        merchant: row.merchant,
        source: "User selection",
        reason,
        reliability: "High",
        reviewRequired: false,
      },
      ...(type !== row.type && {
        eventId: "",
        counterpartId: "",
        originalId: "",
      }),
    };
    return { ...next, selected: row.selected && !issue(next) };
  }

  const classification = (row: ReviewRow, mobile = false) => {
    const types = allowedStatementTypes(row);
    const categories = data.categories.filter(
      ({ type, archived, id }) =>
        !archived && type === row.type && id !== CONTRIBUTION_CATEGORY,
    );
    const subcategories =
      categories
        .find(({ id }) => id === row.categoryId)
        ?.subcategories.filter(({ archived }) => !archived) ?? [];
    const disabled = row.excluded || duplicate(row).status === "Confirmed";
    const update = (
      type: ReviewRow["type"],
      categoryId: string,
      subcategoryId = "",
    ) =>
      patch(
        row,
        classifyRow(
          row,
          type,
          categoryId,
          subcategoryId,
          "You reviewed this classification.",
        ),
      );
    const label = row.merchant + " " + row.rowId;
    const suggested =
      row.classStatus === "Suggested category" &&
      categories.some(({ id }) => id === row.categoryId);
    return (
      <div className="import-row-classification">
        {types.length > 0 && (
          <select
            aria-label={"Transaction type for " + label}
            disabled={disabled}
            value={row.type}
            onChange={(event) =>
              update(event.target.value as TransactionType, "")
            }
          >
            <option value="">Choose type</option>
            {types.map((type) => (
              <option key={type} value={type}>
                {transactionLabels[type]}
              </option>
            ))}
          </select>
        )}
        {(row.type === "income" || row.type === "expense") && (
          <select
            aria-label={"Category for " + label}
            disabled={disabled}
            value={row.categoryId}
            onChange={(event) => update(row.type, event.target.value)}
          >
            <option value="">Choose category</option>
            {categories.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
        {subcategories.length > 0 && (
          <select
            aria-label={"Subcategory for " + label}
            disabled={disabled}
            value={row.subcategoryId}
            onChange={(event) =>
              update(row.type, row.categoryId, event.target.value)
            }
          >
            <option value="">No subcategory</option>
            {subcategories.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
        {suggested && !disabled && (
          <Button
            variant="ghost"
            onClick={() => update(row.type, row.categoryId, row.subcategoryId)}
          >
            Use suggestion
          </Button>
        )}
        {mobile && row.suggestion && <small>{row.suggestion.source}</small>}
      </div>
    );
  };
  const rowStatus = (row: ReviewRow) => {
    if (row.excluded) return "Excluded";
    const status = duplicate(row).status;
    if (status === "Confirmed") return "Confirmed duplicate";
    if (status === "Possible" && !row.keepSeparate) return "Possible duplicate";
    return rowIssue(row, data) ? "Needs review" : row.classStatus;
  };
  const check = (row: ReviewRow) => (
    <input
      type="checkbox"
      aria-label={"Select " + row.merchant + " " + row.rowId}
      checked={row.selected}
      disabled={Boolean(issue(row))}
      onChange={() => patch(row, { selected: !row.selected })}
    />
  );
  const actions = (row: ReviewRow) => (
    <div className="finance-actions review-row-actions">
      <Button
        disabled={row.excluded || duplicate(row).status === "Confirmed"}
        onClick={() => setEditing(row)}
      >
        Edit
      </Button>
      {duplicate(row).status !== "Confirmed" && (
        <Button
          variant="ghost"
          onClick={() =>
            patch(row, { excluded: !row.excluded, selected: false })
          }
        >
          {row.excluded ? "Restore" : "Exclude"}
        </Button>
      )}
      {!row.excluded &&
        duplicate(row).status !== "Confirmed" &&
        (row.type === "income" || row.type === "expense") &&
        row.categoryId &&
        row.classStatus === "Reviewed" &&
        !statementMerchant(row).personalAddress && (
          <Button
            variant="ghost"
            onClick={() => {
              setBulk("category");
              setBulkScope(row);
              setBulkMovement(row.type as "income" | "expense");
              setBulkValue(row.categoryId);
              setBulkSubcategory(row.subcategoryId);
              setReplaceChoices(false);
            }}
          >
            Apply to matching merchants
          </Button>
        )}
      <Button variant="ghost" onClick={() => setRaw(row)}>
        Source
      </Button>
      {duplicate(row).matchId &&
        data.transactions.some(({ id }) => id === duplicate(row).matchId) && (
          <Button
            variant="ghost"
            onClick={() => setMatchId(duplicate(row).matchId)}
          >
            View match
          </Button>
        )}
    </div>
  );

  return (
    <div className="finance-page">
      <SummaryCards
        items={[
          {
            label: "Transaction candidates",
            value: summary
              ? summary.extracted +
                (summary.completeness?.excludedByMapping ?? 0)
              : rows.length,
          },
          { label: "Total debit", value: inr(counts.debit) },
          { label: "Total credit", value: inr(counts.credit) },
          { label: "Selected", value: counts.selected },
          {
            label: "Ready to import",
            value: rows.filter((row) => !issue(row)).length,
          },
          {
            label: "Excluded",
            value: rows.filter(
              (row) => row.excluded || duplicate(row).status === "Confirmed",
            ).length,
          },
          { label: "Confirmed duplicates", value: counts.confirmed },
          { label: "Possible duplicates", value: counts.possible },
          {
            label: "Needs review",
            value:
              rows.filter(
                (row) =>
                  !row.excluded &&
                  duplicate(row).status !== "Confirmed" &&
                  Boolean(issue(row)),
              ).length + (summary?.rejected.length ?? 0),
          },
          { label: "Uncategorized", value: counts.uncategorized },
        ]}
      />
      <section className="panel event-section">
        <div className="panel-header">
          <div>
            <h2>Review transactions</h2>
            {destination && (
              <p>Destination account {statementAccountLabel(destination)}</p>
            )}
          </div>
        </div>
        {summary?.completeness && (
          <p className="empty-text">
            Reconciliation{" "}
            {summary.completeness.status === "mismatch"
              ? "has differences"
              : "is " + summary.completeness.status}
            . Duplicate and excluded rows remain in the review.
          </p>
        )}
        <div className="finance-filter-fields">
          <label>
            Search statement rows
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <label>
            Filter rows
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All rows</option>
              <option value="ready">Ready</option>
              <option value="review">Needs review</option>
              <option value="duplicates">Duplicates</option>
              <option value="excluded">Excluded</option>
              <option value="special">Specialized transactions</option>
              <option value="uncertain">Low confidence</option>
              <option value="uncategorized">Uncategorized</option>
              {["Unique", "Possible", "Confirmed"].map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
          <label>
            Suggestion source
            <select
              value={sourceFilter}
              onChange={(event) => {
                setSourceFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All sources</option>
              {suggestionSources.map((source) => (
                <option key={source}>{source}</option>
              ))}
            </select>
          </label>
          <label>
            Movement
            <select
              value={movementFilter}
              onChange={(event) => {
                setMovementFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All movements</option>
              <option value="debit">Unclassified debit</option>
              <option value="credit">Unclassified credit</option>
              {Object.entries(transactionLabels).map(([type, label]) => (
                <option key={type} value={type}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Category filter
            <select
              value={categoryFilter}
              onChange={(event) => {
                setCategoryFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All categories</option>
              {data.categories
                .filter(({ archived }) => !archived)
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            From date
            <input
              type="date"
              value={fromDate}
              onChange={(event) => {
                setFromDate(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <label>
            Through date
            <input
              type="date"
              value={toDate}
              onChange={(event) => {
                setToDate(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <label>
            Sort rows
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
            >
              <option value="date">Date</option>
              <option value="amount">Highest amount</option>
              <option value="merchant">Merchant</option>
            </select>
          </label>
          <label>
            Rows per page
            <select
              value={pageSize}
              onChange={(event) => {
                setPageSize(Number(event.target.value));
                setPage(1);
              }}
            >
              {[5, 25, 50, 100].map((size) => (
                <option key={size}>{size}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="empty-text" role="status">
          {filtered.length} of {rows.length} normalized rows match these filters
          · {selected.length} selected across all pages
        </p>
        <div className="finance-actions">
          <label className="phase3-check">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={selectVisible}
              disabled={!eligible.length}
            />{" "}
            Select visible eligible rows
          </label>
          <Button
            disabled={!allEligible.length}
            onClick={() => {
              const ids = new Set(allEligible.map(({ rowId }) => rowId));
              onChange(
                rows.map((row) => ({ ...row, selected: ids.has(row.rowId) })),
              );
            }}
          >
            Select all eligible
          </Button>
          <Button
            disabled={
              !selected.length ||
              !sameType ||
              (selectedType !== "expense" && selectedType !== "income")
            }
            onClick={() => {
              setBulk("category");
              setBulkScope("selected");
              setBulkValue("");
              setBulkSubcategory("");
              setReplaceChoices(false);
            }}
          >
            Assign category
          </Button>
          <Button
            disabled={!filtered.length}
            onClick={() => {
              setBulk("category");
              setBulkScope("filtered");
              setBulkMovement("expense");
              setBulkValue("");
              setBulkSubcategory("");
              setReplaceChoices(false);
            }}
          >
            Categorize filtered
          </Button>
          <Button
            disabled={!filtered.some((row) => !issue(row))}
            onClick={() => {
              const ids = new Set(
                filtered.filter((row) => !issue(row)).map(({ rowId }) => rowId),
              );
              onChange(
                rows.map((row) =>
                  ids.has(row.rowId) ? { ...row, selected: true } : row,
                ),
              );
            }}
          >
            Select eligible matches
          </Button>
          <Button
            disabled={!selected.length}
            onClick={() =>
              onChange(
                rows.map((row) =>
                  row.selected
                    ? { ...row, excluded: true, selected: false }
                    : row,
                ),
              )
            }
          >
            Exclude selected
          </Button>
          <Button
            disabled={!selected.length}
            onClick={() => {
              setBulk("rules");
              setReplaceChoices(false);
            }}
          >
            Apply merchant rules
          </Button>
          <Button
            disabled={
              !selected.length || !sameType || selectedType !== "expense"
            }
            onClick={() => {
              setBulk("event");
              setBulkValue("");
            }}
          >
            Assign event
          </Button>
          <Button
            disabled={!selected.length}
            variant="ghost"
            onClick={() =>
              onChange(rows.map((row) => ({ ...row, selected: false })))
            }
          >
            Clear selection
          </Button>
        </div>
        {visible.length ? (
          <>
            <div className="transaction-table-wrap">
              <table className="transaction-table import-review-table">
                <thead>
                  <tr>
                    {[
                      "Select",
                      "Date",
                      "Merchant",
                      "Movement",
                      "Classification",
                      "Status",
                      "Actions",
                    ].map((label) => (
                      <th scope="col" key={label}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr
                      key={row.rowId}
                      data-selected={row.selected}
                      data-excluded={row.excluded}
                    >
                      <td>{check(row)}</td>
                      <td className="transaction-date">{dayLabel(row.date)}</td>
                      <td>
                        <strong
                          className="review-merchant"
                          title={row.merchant}
                        >
                          {row.merchant}
                        </strong>
                        {pdfSourceLabel(row.rowId) && (
                          <small>{pdfSourceLabel(row.rowId)}</small>
                        )}
                      </td>
                      <td>
                        <strong>{inr(row.amount)}</strong>
                        <small>{row.direction}</small>
                      </td>
                      <td>{classification(row)}</td>
                      <td>
                        {rowStatus(row)}
                        <small>
                          {duplicate(row).status === "Confirmed"
                            ? "Already recorded. Excluded from posting."
                            : row.suggestion &&
                              row.suggestion.source +
                                " \u00b7 " +
                                row.suggestion.reliability}
                        </small>
                      </td>
                      <td>{actions(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="transaction-cards">
              {visible.map((row) => (
                <article
                  className="transaction-mobile-card"
                  key={row.rowId}
                  data-selected={row.selected}
                  data-excluded={row.excluded}
                >
                  <div className="finance-inline">
                    {check(row)}
                    <strong
                      className="finance-grow review-merchant"
                      title={row.merchant}
                    >
                      {row.merchant}
                    </strong>
                    <strong>{inr(row.amount)}</strong>
                  </div>
                  <p>
                    {dayLabel(row.date)} {"\u00b7"} {row.direction}
                  </p>
                  <div className="finance-inline">
                    <span className="finance-tag">{rowStatus(row)}</span>
                  </div>
                  {duplicate(row).status === "Confirmed" && (
                    <small>Already recorded. Excluded from posting.</small>
                  )}
                  {classification(row, true)}
                  {actions(row)}
                </article>
              ))}
            </div>
            <div className="finance-actions">
              <Button
                disabled={current <= 1}
                onClick={() => setPage(current - 1)}
              >
                Previous page
              </Button>
              <span className="empty-text">
                Page {current} of {pageCount}
              </span>
              <Button
                disabled={current >= pageCount}
                onClick={() => setPage(current + 1)}
              >
                Next page
              </Button>
            </div>
          </>
        ) : (
          <EmptyState
            title="No matching rows"
            description="Change the search or filter to see the extracted rows."
          />
        )}
      </section>
      {editing && (
        <ReviewEditor
          row={editing}
          rows={rows}
          data={data}
          context={context}
          onClose={() => setEditing(undefined)}
          onChangeDestination={onChangeDestination}
          onSave={(next) => {
            patch(editing, next);
            setEditing(undefined);
          }}
        />
      )}
      {match && (
        <TransactionDetails row={match} onClose={() => setMatchId(undefined)} />
      )}
      {raw && (
        <FinanceDialog
          title="Extracted source row"
          description={
            context.previewId ? context.name : "Fictional statement data."
          }
          onClose={() => setRaw(undefined)}
        >
          {pdfFile && raw.source && (
            <PdfSourceLink file={pdfFile} page={raw.source.page} />
          )}
          <dl className="finance-facts">
            {Object.entries({
              "Source row": raw.rowId,
              "Payment channel": statementMerchant(raw).channel ?? "Unknown",
              "Extracted date": raw.raw?.date ?? "—",
              "Extracted money":
                [
                  raw.raw?.debit,
                  raw.raw?.credit,
                  raw.raw?.amount,
                  raw.raw?.indicator,
                ]
                  .filter(Boolean)
                  .join(" · ") || "—",
              "Source continuation": raw.source?.end
                ? `Page ${raw.source.end.page}, line ${raw.source.end.line}`
                : "—",
              "Review notes": raw.corrected
                ? "Financial fields were confirmed against the original by the reviewer."
                : raw.warnings?.join(" ") || "—",
              "Original description": raw.description,
              "Original merchant": raw.sourceMerchant ?? raw.merchant,
              "Source posting date": dayLabel(raw.sourceDate ?? raw.date),
              "Value date": raw.valueDate ? dayLabel(raw.valueDate) : "—",
              [raw.direction]: inr(raw.amount),
              "Running balance":
                raw.runningBalance === undefined
                  ? "—"
                  : inr(raw.runningBalance),
              "Bank reference": raw.reference ?? "—",
              Duplicate: duplicate(raw).explanation ?? "No match",
              "Suggestion reason": raw.suggestion?.reason ?? "No suggestion",
              ...(raw.suggestion?.conflicts
                ? {
                    "Overlapping rule targets": raw.suggestion.conflicts
                      .map(
                        ({ categoryId }) =>
                          data.categories.find(({ id }) => categoryId === id)
                            ?.name ?? "Unavailable category",
                      )
                      .join(", "),
                  }
                : {}),
            }).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </FinanceDialog>
      )}
      {bulk && (
        <FinanceDialog
          title={
            bulk === "category"
              ? "Bulk category assignment"
              : bulk === "rules"
                ? "Apply merchant rules"
                : "Bulk event assignment"
          }
          description={
            bulk === "rules"
              ? ruleChanges.length + " selected rows match eligible rules."
              : bulk === "category"
                ? categoryChanges.length + " matching transactions will change."
                : "Apply to " + selected.length + " selected rows."
          }
          onClose={() => setBulk(undefined)}
        >
          <form
            className="finance-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (bulk === "rules") {
                const eligible = new Set(ruleChanges.map(({ rowId }) => rowId));
                onChange(
                  rows.map((row) => {
                    if (!eligible.has(row.rowId)) return row;
                    const suggestion = applicable!.get(row.rowId)!;
                    return {
                      ...row,
                      suggestion,
                      categoryId: suggestion.categoryId!,
                      subcategoryId: suggestion.subcategoryId ?? "",
                      classStatus: "Matched rule",
                      rememberMerchant: false,
                    };
                  }),
                );
                setBulk(undefined);
                return;
              }
              if (bulk === "category") {
                const targets = new Set(
                  categoryChanges.map(({ rowId }) => rowId),
                );
                onChange(
                  rows.map((row) =>
                    targets.has(row.rowId)
                      ? classifyRow(
                          row,
                          bulkType ?? "",
                          bulkValue,
                          bulkSubcategory,
                          "You assigned this category in bulk.",
                        )
                      : row,
                  ),
                );
                setBulk(undefined);
                return;
              }
              onChange(
                rows.map((row) =>
                  row.selected ? { ...row, eventId: bulkValue } : row,
                ),
              );
              setBulk(undefined);
            }}
          >
            {bulk === "category" && bulkScope === "filtered" && (
              <label>
                Transaction type
                <select
                  value={bulkMovement}
                  onChange={(event) => {
                    setBulkMovement(
                      event.target.value === "income" ? "income" : "expense",
                    );
                    setBulkValue("");
                    setBulkSubcategory("");
                  }}
                >
                  <option value="expense">Expense</option>
                  <option value="income">Income</option>
                </select>
              </label>
            )}
            {bulk !== "rules" && (
              <label>
                {bulk === "category" ? "Category" : "Event"}
                <select
                  value={bulkValue}
                  required={bulk === "category"}
                  onChange={(e) => {
                    setBulkValue(e.target.value);
                    setBulkSubcategory("");
                  }}
                >
                  <option value="">
                    {bulk === "category"
                      ? "Choose category"
                      : "Regular expense"}
                  </option>
                  {(bulk === "category"
                    ? bulkCategories
                    : data.events.filter(acceptsNewEventEntries)
                  ).map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {bulk === "category" && bulkSubcategories.length > 0 && (
              <label>
                Subcategory
                <select
                  value={bulkSubcategory}
                  onChange={(event) => setBulkSubcategory(event.target.value)}
                >
                  <option value="">None</option>
                  {bulkSubcategories.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {overrides > 0 && bulk !== "event" && (
              <label className="phase3-check">
                <input
                  type="checkbox"
                  checked={replaceChoices}
                  onChange={(event) => setReplaceChoices(event.target.checked)}
                />
                Replace explicitly reviewed categories
              </label>
            )}
            <div className="dialog-actions">
              <Button
                variant="primary"
                type="submit"
                disabled={
                  bulk === "rules"
                    ? !ruleChanges.length
                    : bulk === "category" &&
                      (!bulkValue || !categoryChanges.length)
                }
              >
                Apply assignment
              </Button>
            </div>
          </form>
        </FinanceDialog>
      )}
    </div>
  );
}
