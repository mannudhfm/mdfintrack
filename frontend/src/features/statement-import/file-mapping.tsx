import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { dayLabel, inr } from "@/utils/format";
import { PdfSourceLink } from "./pdf-source-link";
import {
  mappingFields,
  type ExtractionSummary,
  type MappingField,
  type StatementMapping,
  type UploadPreview,
} from "./upload-contract";

const labels: Record<MappingField, string> = {
  date: "Transaction date",
  valueDate: "Value date",
  description: "Description",
  debit: "Debit",
  credit: "Credit",
  amount: "Signed amount",
  indicator: "DR/CR indicator",
  reference: "Reference number",
  balance: "Running balance",
  currency: "Currency",
};

function hasRequiredColumns({ columns }: StatementMapping) {
  return (
    columns.date !== undefined &&
    columns.description !== undefined &&
    (columns.amount !== undefined ||
      columns.debit !== undefined ||
      columns.credit !== undefined)
  );
}

export function MappingForm({
  upload,
  mapping,
  change,
  submit,
  pending,
  blocked,
  destination,
}: {
  upload: UploadPreview;
  mapping: StatementMapping;
  change: (next: StatementMapping) => void;
  submit: () => void;
  pending: boolean;
  blocked?: boolean;
  destination?: ReactNode;
}) {
  const sheet = upload.sheets[mapping.sheet];
  if (!sheet) return null;
  const pdf = upload.pdf;
  const header = sheet.rows.find(({ number }) => number === mapping.header);
  const sample = pdf
    ? sheet.rows.filter(({ number }) => number !== mapping.header)
    : sheet.rows;
  const candidateCount = pdf?.diagnostics?.pages.reduce(
    (total, page) => total + page.candidates,
    0,
  );
  const suggested = Boolean(pdf && hasRequiredColumns(sheet.mapping));
  const defaultMapping =
    JSON.stringify(mapping) === JSON.stringify(sheet.mapping);
  const printedPeriod = upload.analysis?.statementPeriod;
  const observedRange = upload.analysis?.dateRange;
  const range = defaultMapping ? (printedPeriod ?? observedRange) : undefined;
  const reviewScope =
    mapping.firstRow !== undefined || mapping.lastRow !== undefined
      ? "the selected row range"
      : "the full statement";
  const MappingPanel = pdf ? "details" : "div";
  const reviewButton = (
    <Button
      type="submit"
      variant="primary"
      disabled={
        pending || blocked || (Boolean(pdf) && !hasRequiredColumns(mapping))
      }
    >
      {pending
        ? "Validating statement…"
        : pdf
          ? candidateCount && reviewScope === "the full statement"
            ? "Review " +
              candidateCount +
              (candidateCount === 1 ? " transaction" : " transactions")
            : "Review transactions"
          : "Validate mapped rows"}
    </Button>
  );
  const rowPreview = (
    <div
      className="statement-preview"
      tabIndex={0}
      role="region"
      aria-label="Statement row preview"
    >
      <table>
        <caption>
          {pdf
            ? `${sample.length} sample rows. Review checks ${reviewScope}.`
            : `Representative rows from ${sheet.name}`}
        </caption>
        <thead>
          <tr>
            <th scope="col">Row</th>
            {Array.from({ length: sheet.width }, (_, index) => (
              <th scope="col" key={index}>
                {(pdf && header?.cells[index]) || `Column ${index + 1}`}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sample.map(({ number, cells, source }) => (
            <tr key={number}>
              <th scope="row">
                {number}
                {source && (
                  <div>
                    Page {source.page} · line {source.line}
                    {source.method === "ocr" ? " · OCR" : ""}
                  </div>
                )}
              </th>
              {Array.from({ length: sheet.width }, (_, index) => (
                <td key={index}>{cells[index] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!blocked && !pending) submit();
  }
  return (
    <form className="finance-form" onSubmit={onSubmit}>
      {pdf && (
        <div className="statement-analysis">
          <dl className="statement-analysis-facts">
            <div>
              <dt>Transaction candidates</dt>
              <dd>{candidateCount ?? Math.max(0, sheet.rowCount - 1)}</dd>
            </div>
            <div>
              <dt>Pages processed</dt>
              <dd>
                {pdf.diagnostics?.pages.length ?? pdf.pages} of {pdf.pages}
              </dd>
            </div>
            <div>
              <dt>Detected bank</dt>
              <dd>
                {pdf.institutionHint ?? "Unknown"}
                {pdf.accountLastFour &&
                  " \u00b7 Account ending " + pdf.accountLastFour}
              </dd>
            </div>
            <div>
              <dt>
                {defaultMapping && printedPeriod
                  ? "Statement period"
                  : "Transaction dates"}
              </dt>
              <dd>
                {range
                  ? dayLabel(range.from) +
                    (range.through === range.from
                      ? ""
                      : " to " + dayLabel(range.through))
                  : "Check after column mapping"}
                {defaultMapping &&
                  printedPeriod &&
                  observedRange &&
                  (printedPeriod.from !== observedRange.from ||
                    printedPeriod.through !== observedRange.through) && (
                    <small className="empty-text">
                      {" "}
                      Posting dates {dayLabel(observedRange.from)} to{" "}
                      {dayLabel(observedRange.through)}
                    </small>
                  )}
              </dd>
            </div>
            <div>
              <dt>Column mapping</dt>
              <dd>
                {hasRequiredColumns(mapping)
                  ? "Ready to review"
                  : "Needs mapping"}
              </dd>
            </div>
            <div>
              <dt>Reconciliation</dt>
              <dd>
                {!defaultMapping
                  ? "Check in review"
                  : upload.analysis?.reconciliation === "reconciled"
                    ? "Reconciled"
                    : upload.analysis?.reconciliation === "mismatch"
                      ? "Differences found"
                      : "Unverified"}
              </dd>
            </div>
          </dl>
          {destination}{" "}
          {pdf.ocrPages.length > 0 && (
            <p>
              OCR used on pages {pdf.ocrPages.join(", ")}. Verify the dates,
              amounts, and debit or credit directions against the PDF.
            </p>
          )}
          {pdf.omittedPages.length > 0 && (
            <p className="negative" role="alert">
              Pages {pdf.omittedPages.join(", ")} could not be mapped and will
              be excluded.
            </p>
          )}
          {pdf.diagnostics && (
            <details>
              <summary>Extraction details by page</summary>
              <ul>
                {pdf.diagnostics.pages.map((page) => (
                  <li key={page.page}>
                    Page {page.page} · {page.textItems} text items ·{" "}
                    {page.tableRegions} table regions · {page.candidates}{" "}
                    candidates{page.ocrAttempted ? " · OCR attempted" : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {pdf && reviewButton}
      {pdf && (
        <details className="min-w-0">
          <summary>Preview {sample.length} sample rows</summary>
          {rowPreview}
        </details>
      )}
      <MappingPanel
        className="min-w-0"
        open={pdf && !suggested ? true : undefined}
      >
        {pdf && <summary>Adjust column mapping</summary>}
        <div className="finance-form">
          <div className="finance-fields">
            {(!pdf || upload.sheets.length > 1) && (
              <label>
                {upload.pdf ? "Statement table" : "Workbook sheet"}
                <select
                  value={mapping.sheet}
                  onChange={(e) => {
                    const next = upload.sheets[Number(e.target.value)];
                    if (next) change(next.mapping);
                  }}
                >
                  {upload.sheets.map((item, index) => (
                    <option key={index} value={index}>
                      {item.name} · {item.rowCount} rows
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Header row number
              <input
                type="number"
                min={1}
                max={1048576}
                required
                value={mapping.header}
                onChange={(e) =>
                  change({ ...mapping, header: Number(e.target.value) })
                }
              />
            </label>
            <label>
              Date order
              <select
                value={mapping.dateOrder}
                onChange={(e) =>
                  change({
                    ...mapping,
                    dateOrder: e.target.value as StatementMapping["dateOrder"],
                  })
                }
              >
                <option value="unambiguous">Require unambiguous dates</option>
                <option value="day-first">Day first (DD/MM/YYYY)</option>
                <option value="month-first">Month first (MM/DD/YYYY)</option>
              </select>
            </label>
            {upload.pdf && (
              <>
                <label>
                  First transaction row (optional)
                  <input
                    type="number"
                    min={mapping.header + 1}
                    max={sheet.rowCount}
                    value={mapping.firstRow ?? ""}
                    onChange={(event) =>
                      change({
                        ...mapping,
                        firstRow: event.target.value
                          ? Number(event.target.value)
                          : undefined,
                      })
                    }
                  />
                </label>
                <label>
                  Last transaction row (optional)
                  <input
                    type="number"
                    min={mapping.firstRow ?? mapping.header + 1}
                    max={sheet.rowCount}
                    value={mapping.lastRow ?? ""}
                    onChange={(event) =>
                      change({
                        ...mapping,
                        lastRow: event.target.value
                          ? Number(event.target.value)
                          : undefined,
                      })
                    }
                  />
                </label>
              </>
            )}
          </div>
          {!pdf && rowPreview}
          <div className="finance-fields">
            {mappingFields.map((field) => (
              <label key={field}>
                {labels[field]} column
                <select
                  value={mapping.columns[field] ?? ""}
                  required={field === "date" || field === "description"}
                  onChange={(e) => {
                    const columns = { ...mapping.columns };
                    if (e.target.value === "") delete columns[field];
                    else columns[field] = Number(e.target.value);
                    change({ ...mapping, columns });
                  }}
                >
                  <option value="">Unmapped</option>
                  {Array.from({ length: sheet.width }, (_, index) => (
                    <option key={index} value={index}>
                      Column {index + 1}
                      {header?.cells[index] ? " · " + header.cells[index] : ""}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <p className="empty-text">
            Debit means money withdrawn. Credit means money deposited. Use a
            signed amount only for statements with a single amount column. Leave
            absent fields unmapped and leave row limits blank to check every
            row.
          </p>
        </div>
      </MappingPanel>
      {!pdf && reviewButton}
    </form>
  );
}

export function ExtractionIssues({
  summary,
  pdf,
  file,
  correct,
}: {
  summary: ExtractionSummary;
  pdf?: UploadPreview["pdf"];
  file?: File | string;
  correct?: (candidate: ExtractionSummary["rejected"][number]) => void;
}) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(summary.rejected.length / 10));
  const activePage = Math.min(page, pageCount);
  const unresolved = summary.rejected.slice(
    (activePage - 1) * 10,
    activePage * 10,
  );
  if (
    !summary.completeness &&
    !summary.rejected.length &&
    !summary.warnings.length
  )
    return null;
  const quality = summary.completeness;
  return (
    <section
      className="panel event-section"
      aria-labelledby="statement-issues-title"
    >
      <h3 id="statement-issues-title">Extraction and reconciliation</h3>
      {quality && (
        <div>
          <p>
            {pdf?.diagnostics?.pages.length ?? pdf?.pages ?? 0} pages processed
            · {summary.extracted + quality.excludedByMapping} candidates ·{" "}
            {quality.normalized} normalized · {summary.rejected.length}{" "}
            unresolved · {quality.excludedByMapping} outside mapping
          </p>
          <p>
            Statement reconciliation: {quality.status}. Debits{" "}
            {inr(quality.debit)} · credits {inr(quality.credit)}
            {quality.declaredCount === undefined
              ? ""
              : ` · ${quality.declaredCount} transactions declared`}
          </p>
          <small>
            Candidate counts are estimates from the extracted layout. Statement
            balances do not change the account balance.
          </small>
        </div>
      )}
      {Boolean(pdf?.diagnostics?.unparsed.length) && (
        <details>
          <summary>
            {pdf!.diagnostics!.unparsed.length} unparsed source regions
          </summary>
          <ul>
            {pdf!.diagnostics!.unparsed.map((region) => (
              <li key={`${region.page}-${region.firstLine}-${region.reason}`}>
                Page {region.page}, lines {region.firstLine}–{region.lastLine} ·{" "}
                {region.reason.replaceAll("-", " ")}
                {file && <PdfSourceLink file={file} page={region.page} />}
              </li>
            ))}
          </ul>
        </details>
      )}
      {summary.warnings.length > 0 && (
        <ul>
          {summary.warnings.map((warning, i) => (
            <li key={i}>{warning}</li>
          ))}
        </ul>
      )}
      {summary.rejected.length > 0 && (
        <details>
          <summary>
            {summary.rejected.length}{" "}
            {pdf
              ? "unresolved transaction candidates"
              : "invalid rows excluded"}
          </summary>
          <ul>
            {unresolved.map((candidate) => (
              <li key={candidate.row}>
                {candidate.source
                  ? "Page " +
                    candidate.source.page +
                    ", line " +
                    candidate.source.line
                  : "Row " + candidate.row}
                . {candidate.message}
                {candidate.raw?.description && (
                  <p className="break-words">{candidate.raw.description}</p>
                )}
                {correct && candidate.correctable && (
                  <Button onClick={() => correct(candidate)}>
                    Correct row {candidate.row}
                  </Button>
                )}
                {file && candidate.source && (
                  <PdfSourceLink file={file} page={candidate.source.page} />
                )}
              </li>
            ))}
          </ul>
          {pageCount > 1 && (
            <div className="finance-actions">
              <Button
                disabled={activePage === 1}
                onClick={() => setPage(activePage - 1)}
              >
                Previous unresolved page
              </Button>
              <span>
                Unresolved page {activePage} of {pageCount}
              </span>
              <Button
                disabled={activePage === pageCount}
                onClick={() => setPage(activePage + 1)}
              >
                Next unresolved page
              </Button>
            </div>
          )}
        </details>
      )}
    </section>
  );
}
