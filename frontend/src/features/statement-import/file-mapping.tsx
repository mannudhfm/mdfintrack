import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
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

export function MappingForm({
  upload,
  mapping,
  change,
  submit,
  pending,
}: {
  upload: UploadPreview;
  mapping: StatementMapping;
  change: (next: StatementMapping) => void;
  submit: () => void;
  pending: boolean;
}) {
  const sheet = upload.sheets[mapping.sheet];
  if (!sheet) return null;
  const header = sheet.rows.find(({ number }) => number === mapping.header);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }
  return (
    <form className="finance-form" onSubmit={onSubmit}>
      <div className="finance-fields">
        <label>
          Workbook sheet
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
      </div>
      <div
        className="statement-preview"
        tabIndex={0}
        role="region"
        aria-label="Statement row preview"
      >
        <table>
          <caption>Representative rows from {sheet.name}</caption>
          <thead>
            <tr>
              <th scope="col">Row</th>
              {Array.from({ length: sheet.width }, (_, index) => (
                <th scope="col" key={index}>
                  Column {index + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map(({ number, cells }) => (
              <tr key={number}>
                <th scope="row">{number}</th>
                {Array.from({ length: sheet.width }, (_, index) => (
                  <td key={index}>{cells[index] ?? ""}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
        Choose a signed amount or debit and credit columns. Statements must use
        INR. An unmapped currency column uses the selected INR account.
      </p>
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Validating statement…" : "Validate mapped rows"}
      </Button>
    </form>
  );
}

export function ExtractionIssues({ summary }: { summary: ExtractionSummary }) {
  if (!summary.rejected.length && !summary.warnings.length) return null;
  return (
    <section
      className="panel event-section"
      aria-labelledby="statement-issues-title"
    >
      <h3 id="statement-issues-title">
        Extraction and reconciliation warnings
      </h3>
      {summary.warnings.length > 0 && (
        <ul>
          {summary.warnings.map((warning, i) => (
            <li key={i}>{warning}</li>
          ))}
        </ul>
      )}
      {summary.rejected.length > 0 && (
        <details>
          <summary>{summary.rejected.length} invalid rows excluded</summary>
          <ul>
            {summary.rejected.map(({ row, message }) => (
              <li key={row}>
                Row {row}. {message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
