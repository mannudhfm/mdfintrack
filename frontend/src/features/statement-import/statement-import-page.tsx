import { useState } from "react";
import { Link } from "react-router-dom";
import { useAppSelector, useAppStore } from "@/app/store";
import { pathPart, request, useRemoteWrite } from "@/app/financial-actions";
import { EmptyState, FinanceDialog } from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import type { ImportBatch } from "@/features/financial/model";
import { dayLabel, inr, monthLabel } from "@/utils/format";
import { undoInspection } from "./import-commands";
import { ImportWizard } from "./import-wizard";

function ImportHistory() {
  const data = useAppSelector((state) => state.financial.data);
  const store = useAppStore();
  const remote = useRemoteWrite();
  const [query, setQuery] = useState("");
  const [account, setAccount] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [open, setOpen] = useState<{ id: string; mode: "details" | "undo" }>();
  const [failure, setFailure] = useState("");
  const invalidDates = Boolean(from && to && from > to);
  const accounts = new Map(data.accounts.map(({ id, name }) => [id, name]));
  const records = [...data.importBatches]
    .filter((batch) => {
      const date = batch.importedAt.slice(0, 10);
      return (
        !invalidDates &&
        (!account || batch.accountId === account) &&
        (!from || date >= from) &&
        (!to || date <= to) &&
        [batch.name, batch.institution, batch.id, batch.period].some((item) =>
          item.toLowerCase().includes(query.trim().toLowerCase()),
        )
      );
    })
    .sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  const selected = data.importBatches.find(({ id }) => id === open?.id);
  const impact =
    open?.mode === "undo" && selected
      ? undoInspection(data, selected.id)
      : undefined;
  function openBatch(batch: ImportBatch, mode: "details" | "undo") {
    setFailure("");
    setOpen({ id: batch.id, mode });
  }
  return (
    <section className="panel event-section" id="import-history">
      <div className="panel-header">
        <div>
          <h2>Import history</h2>
          <p>
            Review confirmed statement batches and reverse eligible imports.
          </p>
        </div>
      </div>
      <div className="finance-filter-fields">
        <label>
          Search imports
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Institution, statement, or batch ID"
          />
        </label>
        <label>
          Filter by account
          <select value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">All accounts</option>
            {data.accounts.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Imported from
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          Imported to
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      {invalidDates && (
        <p className="negative" role="alert">
          Choose a start date on or before the end date.
        </p>
      )}
      {records.length ? (
        <div className="finance-card-grid">
          {records.map((batch) => (
            <article className="panel finance-record" key={batch.id}>
              <div className="finance-inline">
                <h2 className="finance-grow">{batch.name}</h2>
                <span className="finance-tag">
                  {batch.undoneAt ? "Undone" : "Confirmed"}
                </span>
              </div>
              <p>
                {monthLabel(batch.period)} · {accounts.get(batch.accountId)} ·
                Imported {dayLabel(batch.importedAt.slice(0, 10))}
              </p>
              <p>
                {batch.extracted} extracted · {batch.receipts.length} imported ·{" "}
                {batch.skippedDuplicates} duplicates skipped
              </p>
              <small className="empty-text phase3-break">
                Batch {batch.id}
              </small>
              <div className="finance-actions">
                <Button onClick={() => openBatch(batch, "details")}>
                  Details
                </Button>
                {!batch.undoneAt && (
                  <>
                    <Button variant="ghost" asChild>
                      <Link
                        to={
                          "/transactions?batch=" + encodeURIComponent(batch.id)
                        }
                      >
                        View ledger entries
                      </Link>
                    </Button>
                    <Button onClick={() => openBatch(batch, "undo")}>
                      Undo import
                    </Button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          title="No matching imports"
          description="Confirm a statement import or change the history filters."
        />
      )}
      {selected && (
        <FinanceDialog
          drawer
          title={open?.mode === "undo" ? "Undo import" : selected.name}
          description={
            selected.institution + " · " + monthLabel(selected.period)
          }
          onClose={() => setOpen(undefined)}
        >
          <dl className="finance-facts">
            {Object.entries({
              "Batch ID": selected.id,
              Account: accounts.get(selected.accountId) ?? "—",
              "Statement type":
                selected.statementType === "credit"
                  ? "Credit card"
                  : "Bank account",
              "Imported on": dayLabel(selected.importedAt.slice(0, 10)),
              Status: selected.undoneAt
                ? "Undone " + dayLabel(selected.undoneAt.slice(0, 10))
                : "Confirmed",
              "Extracted rows": selected.extracted,
              "Imported transactions": selected.receipts.length,
              "Skipped duplicates": selected.skippedDuplicates,
            }).map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {open?.mode === "details" && !selected.undoneAt && (
            <Button asChild>
              <Link
                to={"/transactions?batch=" + encodeURIComponent(selected.id)}
              >
                View ledger entries
              </Link>
            </Button>
          )}
          {impact &&
            (impact.issue ? (
              <p className="negative" role="alert">
                {impact.issue}
              </p>
            ) : (
              impact.summary && (
                <>
                  <p>
                    Remove {selected.receipts.length} imported entries with{" "}
                    {inr(impact.summary.income)} income and{" "}
                    {inr(impact.summary.expenses)} net spending.
                  </p>
                  {impact.accounts?.map(({ name, delta }) => (
                    <div className="event-data-row" key={name}>
                      <span>{name} balance change</span>
                      <strong>
                        {delta > 0 ? "+" : ""}
                        {inr(delta)}
                      </strong>
                    </div>
                  ))}
                  {failure && (
                    <p className="negative" role="alert">
                      {failure}
                    </p>
                  )}
                  <div className="dialog-actions">
                    <Button onClick={() => setOpen(undefined)}>Cancel</Button>
                    <Button
                      variant="primary"
                      disabled={remote.pending}
                      onClick={async () => {
                        const issue = await (store.mode === "private"
                          ? remote.save(
                              request(
                                "imports/" + pathPart(selected.id) + "/undo",
                                "POST",
                              ),
                            )
                          : store.undoStatementImport(selected.id));
                        if (issue) setFailure(issue);
                        else setOpen(undefined);
                      }}
                    >
                      {remote.pending ? "Undoing import…" : "Confirm undo"}
                    </Button>
                  </div>
                </>
              )
            ))}
        </FinanceDialog>
      )}
    </section>
  );
}

export function StatementImportPage() {
  const store = useAppStore();
  const remote = useRemoteWrite();
  return (
    <ImportWizard
      commit={(selection, saved, failed) => {
        if (store.mode === "demo")
          return store.commitStatementImport(selection);
        const {
          key,
          name,
          previewId,
          previewRevision,
          savedPdfVersion,
          acknowledgeIssues,
          ...spec
        } = selection.context;
        void key;
        void name;
        const rows = selection.rows
          .filter((row) => row.selected)
          .map((row) => ({
            rowId: row.rowId,
            selected: true,
            keepSeparate: row.keepSeparate,
            rememberMerchant: row.rememberMerchant,
            date: previewId ? undefined : row.date,
            merchant: row.merchant,
            description: previewId ? undefined : row.description,
            amount: previewId ? undefined : row.amount,
            type: row.type || undefined,
            categoryId: row.categoryId || undefined,
            subcategoryId: row.subcategoryId,
            eventId: row.eventId,
            counterpartId: row.counterpartId || undefined,
            originalId: row.originalId || undefined,
          }));
        return remote.save(
          request(
            "imports/confirm",
            "POST",
            previewId
              ? {
                  previewId,
                  savedPdfVersion,
                  acknowledgeIssues: Boolean(acknowledgeIssues),
                  rows,
                }
              : { spec, rows },
          ),
          previewRevision,
          undefined,
          (receipt) => {
            if (receipt.id) saved?.(receipt.id, receipt);
          },
          failed,
        );
      }}
      history={<ImportHistory />}
    />
  );
}
