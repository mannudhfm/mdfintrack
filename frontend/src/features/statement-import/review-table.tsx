import { pdfSourceLabel } from "./source-location";
import { useMemo, useState, type FormEvent } from "react";
import { useAppSelector } from "@/app/store";
import {
  createCategorizer,
  suggestionSources,
  type Suggestion,
} from "./categorization";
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
  transactionLabels,
  type Dataset,
} from "@/features/financial/model";
import { TransactionDetails } from "@/features/transactions/transaction-details";
import { dayLabel, inr } from "@/utils/format";
import {
  allowedStatementTypes,
  duplicateChecker,
  duplicateStatus,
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
    requiresReview: rows.filter((row) => Boolean(rowIssue(row, data))).length,
    uncategorized: rows.filter(
      ({ classStatus }) => classStatus === "Uncategorized",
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
}: {
  row: ReviewRow;
  rows: ReviewRow[];
  context: StatementContext;
  data: Dataset;
  onSave: (row: ReviewRow) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(row);
  const [learn, setLearn] = useState(Boolean(row.rememberMerchant));
  const [issue, setIssue] = useState("");
  const accounts = data.accounts.filter(
    ({ archived, type }) => !archived && type !== "loan",
  );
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
      setIssue(error);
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
          <label>
            Posting account
            <select
              value={draft.accountId}
              disabled={Boolean(context.previewId)}
              onChange={(e) =>
                update({ accountId: e.target.value, keepSeparate: false })
              }
            >
              {accounts.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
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
}: {
  rows: ReviewRow[];
  context: StatementContext;
  onChange: (rows: ReviewRow[]) => void;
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
  const [replaceChoices, setReplaceChoices] = useState(false);
  const [sourceFilter, setSourceFilter] = useState("");
  const counts = useMemo(
    () => reviewCounts(rows, context, data),
    [rows, context, data],
  );
  const categorize = useMemo(() => createCategorizer(data), [data]);
  const duplicate = (row: ReviewRow): Duplicate =>
    counts.duplicates.get(row.rowId) ?? { status: "Unique" };
  const issue = (row: ReviewRow) =>
    rowIssue(row, data) ||
    (duplicate(row).status === "Confirmed"
      ? "Confirmed duplicate"
      : duplicate(row).status === "Possible" && !row.keepSeparate
        ? "Review possible duplicate"
        : "");
  const filtered = rows
    .filter(
      (row) =>
        (row.description + " " + row.merchant)
          .toLowerCase()
          .includes(search.trim().toLowerCase()) &&
        (!sourceFilter || row.suggestion?.source === sourceFilter) &&
        (!filter ||
          (filter === "review" && Boolean(issue(row))) ||
          (filter === "uncertain" &&
            row.suggestion?.reliability === "Uncertain") ||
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
  const pageCount = Math.max(1, Math.ceil(filtered.length / 5));
  const current = Math.min(page, pageCount);
  const visible = filtered.slice((current - 1) * 5, current * 5);
  const selected = rows.filter(({ selected }) => selected);
  const applicable =
    bulk === "rules"
      ? new Map(
          selected.map((row) => [row.rowId, categorize(row, row.accountId)]),
        )
      : undefined;
  const overrides = selected.filter(
    (row) => row.classStatus === "Reviewed",
  ).length;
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
  const allSelected =
    eligible.length > 0 && eligible.every(({ selected }) => selected);
  const match = data.transactions.find(({ id }) => id === matchId);
  const bulkType = selected[0]?.type;
  const sameType = selected.every(({ type }) => type === bulkType);
  const bulkCategories = data.categories.filter(
    ({ type, archived, id }) =>
      type === bulkType && !archived && id !== CONTRIBUTION_CATEGORY,
  );
  function patch(row: ReviewRow, next: Partial<ReviewRow>) {
    onChange(rows.map((item) => (item === row ? { ...item, ...next } : item)));
  }
  function selectVisible() {
    onChange(
      rows.map((row) =>
        eligible.includes(row) ? { ...row, selected: !allSelected } : row,
      ),
    );
  }
  const categoryNames = (row: ReviewRow) => {
    const cat = data.categories.find(({ id }) => id === row.categoryId);
    const sub = cat?.subcategories.find(({ id }) => id === row.subcategoryId);
    return (cat?.name ?? "—") + (sub ? " / " + sub.name : "");
  };
  const reason = (suggestion?: Suggestion) =>
    suggestion && (
      <small>
        {suggestion.source} · {suggestion.reliability}. {suggestion.reason}
        {suggestion.conflicts?.length
          ? " " + suggestion.conflicts.length + " overlapping rules."
          : ""}
      </small>
    );
  const accountName = (row: ReviewRow) =>
    data.accounts.find(({ id }) => id === row.accountId)?.name ?? "—";
  const eventName = (row: ReviewRow) =>
    data.events.find(({ id }) => id === row.eventId)?.name ?? "—";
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
      <Button onClick={() => setEditing(row)}>Edit</Button>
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
          { label: "Extracted rows", value: rows.length },
          { label: "Total debit", value: inr(counts.debit) },
          { label: "Total credit", value: inr(counts.credit) },
          { label: "Selected", value: counts.selected },
          { label: "Confirmed duplicates", value: counts.confirmed },
          { label: "Possible duplicates", value: counts.possible },
          { label: "Needs review", value: counts.requiresReview },
          { label: "Uncategorized", value: counts.uncategorized },
        ]}
      />
      <section className="panel event-section">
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
              <option value="review">Needs review</option>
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
        </div>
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
            disabled={
              !selected.length ||
              !sameType ||
              (bulkType !== "expense" && bulkType !== "income")
            }
            onClick={() => {
              setBulk("category");
              setBulkValue("");
              setReplaceChoices(false);
            }}
          >
            Assign category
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
            disabled={!selected.length || !sameType || bulkType !== "expense"}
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
            Exclude selected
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
                      "Original description",
                      "Merchant",
                      "Movement",
                      "Type",
                      "Category / subcategory",
                      "Account",
                      "Event",
                      "Classification",
                      "Duplicate",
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
                    <tr key={row.rowId} data-selected={row.selected}>
                      <td>{check(row)}</td>
                      <td className="transaction-date">{dayLabel(row.date)}</td>
                      <td>
                        {row.description}
                        {pdfSourceLabel(row.rowId) && (
                          <p className="empty-text">
                            {pdfSourceLabel(row.rowId)}
                          </p>
                        )}
                      </td>
                      <td>
                        {row.merchant}
                        {row.suggestion?.merchant &&
                          row.suggestion.merchant !== row.merchant && (
                            <div>
                              <small>{row.suggestion.merchant}</small>
                            </div>
                          )}
                      </td>
                      <td>
                        {inr(row.amount)} {row.direction}
                      </td>
                      <td>{row.type ? transactionLabels[row.type] : "—"}</td>
                      <td>{categoryNames(row)}</td>
                      <td>{accountName(row)}</td>
                      <td>{eventName(row)}</td>
                      <td>
                        {row.classStatus}
                        <div>{reason(row.suggestion)}</div>
                      </td>
                      <td>{duplicate(row).status}</td>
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
                >
                  <div className="finance-inline">
                    {check(row)}
                    <strong className="finance-grow">{row.merchant}</strong>
                    <strong>{inr(row.amount)}</strong>
                  </div>
                  <p>
                    {dayLabel(row.date)} · {row.direction} ·{" "}
                    {row.type ? transactionLabels[row.type] : "Unclassified"}
                  </p>
                  <p>{row.description}</p>
                  {pdfSourceLabel(row.rowId) && (
                    <p className="empty-text">{pdfSourceLabel(row.rowId)}</p>
                  )}
                  <p>
                    {accountName(row)} · {categoryNames(row)} · {eventName(row)}
                  </p>
                  <div className="finance-inline">
                    <span className="finance-tag">{row.classStatus}</span>
                    <span className="finance-tag">{duplicate(row).status}</span>
                  </div>
                  {row.suggestion?.merchant &&
                    row.suggestion.merchant !== row.merchant && (
                      <small>{row.suggestion.merchant}</small>
                    )}
                  {reason(row.suggestion)}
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
          <dl className="finance-facts">
            {Object.entries({
              "Source row": raw.rowId,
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
              onChange(
                rows.map((row) =>
                  row.selected
                    ? bulk === "category"
                      ? row.classStatus === "Reviewed" && !replaceChoices
                        ? row
                        : {
                            ...row,
                            categoryId: bulkValue,
                            subcategoryId: "",
                            classStatus: "Reviewed",
                            rememberMerchant: false,
                            suggestion: {
                              merchant:
                                row.suggestion?.merchant || row.merchant,
                              source: "User selection",
                              reason: "You assigned this category in bulk.",
                              reliability: "High",
                              reviewRequired: false,
                            },
                          }
                      : { ...row, eventId: bulkValue }
                    : row,
                ),
              );
              setBulk(undefined);
            }}
          >
            {bulk !== "rules" && (
              <label>
                {bulk === "category" ? "Category" : "Event"}
                <select
                  value={bulkValue}
                  required={bulk === "category"}
                  onChange={(e) => setBulkValue(e.target.value)}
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
                      overrides === selected.length &&
                      !replaceChoices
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
