import { z } from "zod";
import { dateSchema, MAX_MONEY } from "../finance/domain.js";
import { normalize } from "../../../frontend/src/features/statement-import/import-review.js";
import type { ExtractedRow } from "../../../frontend/src/features/statement-import/statement-fixtures.js";
import {
  mappingFields,
  type ExtractionSummary,
  type MappingField,
  type SheetPreview,
  type StatementMapping,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import {
  StatementError,
  maxColumns,
  maxSheets,
  type Cell,
  type Table,
} from "./table.js";

const alias: Record<MappingField, string[]> = {
  date: [
    "date",
    "transaction date",
    "txn date",
    "posting date",
    "trade date",
    "tran date",
    "transaction dt",
  ],
  valueDate: ["value date", "effective date"],
  description: [
    "description",
    "narration",
    "particulars",
    "transaction description",
    "remarks",
    "details",
    "transaction details",
  ],
  debit: [
    "debit",
    "debit amount",
    "withdrawal",
    "withdrawals",
    "withdrawal amount",
    "dr amount",
    "paid out",
    "money out",
  ],
  credit: [
    "credit",
    "credit amount",
    "deposit",
    "deposits",
    "deposit amount",
    "cr amount",
    "paid in",
    "money in",
  ],
  amount: ["amount", "transaction amount", "signed amount", "txn amount"],
  indicator: [
    "dr cr",
    "cr dr",
    "direction",
    "debit credit",
    "credit debit",
    "dr or cr",
  ],
  reference: [
    "reference",
    "reference number",
    "transaction reference",
    "ref no",
    "cheque no",
    "utr",
    "utr number",
    "reference no",
  ],
  balance: [
    "balance",
    "running balance",
    "closing balance",
    "available balance",
  ],
  currency: ["currency", "ccy", "currency code"],
};

export const mappingSchema = z.strictObject({
  sheet: z
    .number()
    .int()
    .min(0)
    .max(maxSheets - 1),
  header: z.number().int().min(1).max(1_048_576),
  dateOrder: z.enum(["unambiguous", "day-first", "month-first"]),
  columns: z.partialRecord(
    z.enum(mappingFields),
    z
      .number()
      .int()
      .min(0)
      .max(maxColumns - 1),
  ),
});

function detectColumns(cells: Cell[]) {
  const columns: StatementMapping["columns"] = {};
  for (const field of mappingFields) {
    const matches = cells.flatMap((cell, index) => {
      const label = normalize(cell.text).replace(/ (?:inr|rs)$/u, "");
      return alias[field].includes(label) ? [index] : [];
    });
    if (matches.length === 1) columns[field] = matches[0];
  }
  if (
    columns.amount !== undefined &&
    (columns.debit !== undefined || columns.credit !== undefined)
  )
    delete columns.amount;
  if (columns.amount === undefined) delete columns.indicator;
  return columns;
}

export function previewTables(tables: Table[]): SheetPreview[] {
  return tables.map((table, sheet) => {
    const candidates = table.rows
      .slice(0, 80)
      .map((row) => {
        const columns = detectColumns(row.cells);
        const essentials =
          columns.date !== undefined &&
          columns.description !== undefined &&
          (columns.amount !== undefined ||
            columns.debit !== undefined ||
            columns.credit !== undefined);
        return {
          row,
          columns,
          score: (essentials ? 100 : 0) + Object.keys(columns).length,
        };
      })
      .sort((a, b) => b.score - a.score);
    const detected = candidates[0];
    const header = detected?.row.number ?? 1;
    const selected = table.rows.findIndex((row) => row.number === header);
    const sample = Array.from(
      new Set([
        ...table.rows.slice(0, 5),
        ...table.rows.slice(Math.max(0, selected), selected + 8),
      ]),
    );
    return {
      name: table.name,
      rowCount: table.rows.length,
      width: table.rows.reduce(
        (width, row) => Math.max(width, row.cells.length),
        0,
      ),
      rows: sample.map((row) => ({
        number: row.number,
        cells: row.cells.map((cell) =>
          cell.kind === "formula"
            ? "Formula (ignored)"
            : cell.text.slice(0, 120),
        ),
      })),
      mapping: {
        sheet,
        header,
        dateOrder: "unambiguous",
        columns: detected?.columns ?? {},
      },
    };
  });
}

function validateMapping(
  table: Table | undefined,
  mapping: StatementMapping,
): asserts table is Table {
  if (!table || !table.rows.some((row) => row.number === mapping.header))
    throw new StatementError("Choose an existing sheet and header row.");
  const { columns } = mapping;
  const indexes = Object.values(columns);
  if (new Set(indexes).size !== indexes.length)
    throw new StatementError("Map each field to a different column.");
  if (
    indexes.some((index) => !table.rows.some((row) => index < row.cells.length))
  )
    throw new StatementError(
      "A mapped column does not exist in the selected sheet.",
    );
  if (columns.date === undefined || columns.description === undefined)
    throw new StatementError("Map the transaction date and description.");
  if (
    columns.amount === undefined &&
    columns.debit === undefined &&
    columns.credit === undefined
  )
    throw new StatementError(
      "Map a signed amount or a debit or credit column.",
    );
  if (
    columns.amount !== undefined &&
    (columns.debit !== undefined || columns.credit !== undefined)
  )
    throw new StatementError(
      "Choose a signed amount or debit and credit columns.",
    );
  if (columns.indicator !== undefined && columns.amount === undefined)
    throw new StatementError(
      "Map a signed amount when using a DR/CR indicator.",
    );
}

const dateIssue = () =>
  new StatementError("Enter a valid date with a four-digit year.");
const months = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const iso = (year: number, month: number, day: number) => {
  const value = [
    String(year).padStart(4, "0"),
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0"),
  ].join("-");
  if (!dateSchema.safeParse(value).success) throw dateIssue();
  return value;
};

export function statementDate(
  cell: Cell,
  order: StatementMapping["dateOrder"],
  epoch1904 = false,
) {
  const text = cell.text.trim();
  if (cell.kind === "number") {
    const match = /^(\d{1,7})(?:\.\d+)?$/.exec(text);
    const serial = Number(match?.[1]);
    if (
      !Number.isInteger(serial) ||
      (!epoch1904 && (serial === 0 || serial === 60))
    )
      throw dateIssue();
    const days = !epoch1904 && serial > 60 ? serial - 1 : serial;
    const epoch = epoch1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
    const date = new Date(epoch + days * 86_400_000);
    return iso(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate(),
    );
  }
  const firstYear =
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:T00:00:00(?:\.0+)?Z)?$/.exec(text);
  if (firstYear)
    return iso(
      Number(firstYear[1]),
      Number(firstYear[2]),
      Number(firstYear[3]),
    );
  const named = /^(\d{1,2})[-/ .]([A-Za-z]{3,9})[-/ .](\d{4})$/.exec(text);
  if (named)
    return iso(
      Number(named[3]),
      months.indexOf(named[2]!.slice(0, 3).toLowerCase()) + 1,
      Number(named[1]),
    );
  const numbered = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/.exec(text);
  if (!numbered) throw dateIssue();
  const first = Number(numbered[1]),
    second = Number(numbered[3]),
    year = Number(numbered[4]);
  if (order === "day-first") return iso(year, second, first);
  if (order === "month-first") return iso(year, first, second);
  if (first > 12 || first === second) return iso(year, second, first);
  if (second > 12) return iso(year, first, second);
  throw new StatementError(
    "This date is ambiguous. Choose day-first or month-first.",
  );
}

export function money(text: string, indicator?: string) {
  let value = text.trim().replace(/^(?:INR\b|Rs\.?|₹)\s*/i, "");
  const suffix = /\s*(DR|CR)$/i.exec(value)?.[1]?.toUpperCase();
  if (suffix) value = value.slice(0, -2).trimEnd();
  const supplied = indicator?.trim().toUpperCase();
  if (supplied && supplied !== "DR" && supplied !== "CR")
    throw new StatementError("Use DR or CR in the mapped indicator column.");
  if (supplied && suffix && supplied !== suffix)
    throw new StatementError("The amount direction indicators disagree.");
  const marker = supplied || suffix;
  const paren = /^\(.*\)$/.test(value);
  if (paren) value = value.slice(1, -1).trim();
  const sign = /^[+-]/.exec(value)?.[0];
  if (sign) value = value.slice(1).trimStart();
  if (
    (paren && sign) ||
    ((paren || sign === "-") && marker === "CR") ||
    (sign === "+" && marker === "DR")
  )
    throw new StatementError("The amount sign and direction disagree.");
  const amount = /^([0-9,]{1,22})(?:\.(\d{1,2}))?$/.exec(value);
  const whole = amount?.[1];
  if (
    !whole ||
    !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})$/.test(whole)
  )
    throw new StatementError(
      "Use a valid INR amount with at most two decimal places.",
    );
  const units =
    BigInt(whole.replaceAll(",", "")) * 100n +
    BigInt((amount?.[2] ?? "").padEnd(2, "0"));
  if (units > BigInt(MAX_MONEY))
    throw new StatementError("The amount exceeds the supported paise range.");
  const paise = Number(units);
  return {
    paise: paren || sign === "-" || marker === "DR" ? -paise : paise,
    marker,
  };
}

export type NormalizedRow = ExtractedRow & {
  sourceRow: number;
  normalizedDescription: string;
  currency: "INR";
  signedAmount: number;
  debit: number;
  credit: number;
  validationStatus: "valid";
  warnings: string[];
};

export function normalizeTable(
  tables: Table[],
  mapping: StatementMapping,
  card: boolean,
) {
  const table = tables[mapping.sheet];
  validateMapping(table, mapping);
  const columns = mapping.columns;
  const accepted: NormalizedRow[] = [];
  const summary: ExtractionSummary = {
    extracted: 0,
    rejected: [],
    warnings: [],
  };
  let opening: number | undefined, closing: number | undefined;
  for (const row of table.rows) {
    if (row.number === mapping.header) continue;
    const first = row.cells.findIndex((cell) => cell.text.trim());
    const labelText = row.cells[first]?.text ?? "";
    const description = row.cells[columns.description!]?.text ?? "";
    const dateText = row.cells[columns.date!]?.text ?? "";
    const descriptionMarker =
      /^\s*(opening|closing)\s+balance\s*(?::\s*(.*))?$/i.exec(description);
    const marker =
      descriptionMarker ??
      (!dateText.trim() || first === columns.date
        ? /^\s*(opening|closing)\s+balance\b\s*:?\s*(.*)$/i.exec(labelText)
        : null);
    if (marker) {
      const label = marker[1]!.toLowerCase();
      try {
        const balanceCell =
          columns.balance === undefined
            ? undefined
            : row.cells[columns.balance];
        if (balanceCell?.kind === "formula" || balanceCell?.kind === "error")
          throw new StatementError("Unverified balance cell.");
        const inline = marker[2]?.trim();
        const mapped = balanceCell?.text.trim();
        if (inline && mapped && money(inline).paise !== money(mapped).paise)
          throw new StatementError("Conflicting statement balances.");
        const amounts =
          inline || mapped
            ? [inline || mapped!]
            : row.cells
                .slice((descriptionMarker ? columns.description! : first) + 1)
                .filter(
                  (cell) =>
                    (!cell.kind || cell.kind === "number") && cell.text.trim(),
                )
                .map((cell) => cell.text);
        if (amounts.length !== 1)
          throw new StatementError("Unclear statement balance.");
        const parsed = money(amounts[0]!).paise;
        const existing = label === "opening" ? opening : closing;
        if (existing !== undefined && existing !== parsed)
          throw new StatementError("Conflicting statement balances.");
        if (label === "opening") opening = parsed;
        else closing = parsed;
      } catch {
        summary.warnings.push(
          "Could not verify the " +
            label +
            " balance on row " +
            row.number +
            ".",
        );
      }
      continue;
    }
    if (row.number < mapping.header) continue;
    summary.extracted++;
    try {
      const cell = (field: MappingField): Cell => {
        const index = columns[field];
        const value = index === undefined ? undefined : row.cells[index];
        if (value?.kind === "formula")
          throw new StatementError(
            "Mapped fields cannot use formulas. Cached values were ignored.",
          );
        if (value?.kind === "error")
          throw new StatementError(
            "A mapped spreadsheet cell has an unsupported value.",
          );
        return value ?? { text: "" };
      };
      const description = cell("description").text;
      if (!description.trim() || description.length > 500)
        throw new StatementError(
          "Enter a description between 1 and 500 characters.",
        );
      const currency = cell("currency").text.trim().toUpperCase();
      if (
        (columns.currency !== undefined && !currency) ||
        (currency && currency !== "INR" && currency !== "₹")
      )
        throw new StatementError("This import supports INR statements only.");
      const date = statementDate(
        cell("date"),
        mapping.dateOrder,
        table.epoch1904,
      );
      const value = cell("valueDate");
      const valueDate = value.text.trim()
        ? statementDate(value, mapping.dateOrder, table.epoch1904)
        : undefined;
      const balance = cell("balance").text.trim();
      const runningBalance = balance ? money(balance).paise : undefined;
      const reference = cell("reference").text.trim() || undefined;
      if (reference && reference.length > 160)
        throw new StatementError(
          "Bank references must be at most 160 characters.",
        );
      let signedAmount: number;
      if (columns.amount !== undefined)
        signedAmount = money(cell("amount").text, cell("indicator").text).paise;
      else {
        const rawDebit = cell("debit").text.trim(),
          rawCredit = cell("credit").text.trim();
        const debit = rawDebit ? money(rawDebit) : undefined;
        const credit = rawCredit ? money(rawCredit) : undefined;
        if (
          debit?.marker === "CR" ||
          credit?.marker === "DR" ||
          (credit?.paise ?? 0) < 0 ||
          (debit?.paise && credit?.paise)
        )
          throw new StatementError(
            "Enter one consistent debit or credit amount.",
          );
        signedAmount = (credit?.paise ?? 0) - Math.abs(debit?.paise ?? 0);
      }
      if (!signedAmount)
        throw new StatementError("Enter a nonzero transaction amount.");
      const direction = signedAmount < 0 ? "debit" : "credit";
      accepted.push({
        rowId: "sheet-" + (mapping.sheet + 1) + "-row-" + row.number,
        sourceRow: row.number,
        date,
        valueDate,
        description,
        reference,
        runningBalance,
        merchant: description.trim().replace(/\s+/gu, " ").slice(0, 80),
        normalizedDescription: normalize(description),
        currency: "INR",
        direction,
        amount: Math.abs(signedAmount),
        signedAmount,
        debit: direction === "debit" ? -signedAmount : 0,
        credit: direction === "credit" ? signedAmount : 0,
        validationStatus: "valid",
        warnings: [],
      });
    } catch (error) {
      if (!(error instanceof StatementError)) throw error;
      summary.rejected.push({ row: row.number, message: error.message });
    }
  }
  const ordered =
    accepted[0]?.date && accepted.at(-1)!.date < accepted[0].date
      ? [...accepted].reverse()
      : accepted;
  if (
    ordered.some(
      (row, index) => index > 0 && row.date < ordered[index - 1]!.date,
    )
  )
    summary.warnings.push(
      "Statement dates are out of sequence. Review the running balance order.",
    );
  const delta = (row: NormalizedRow) =>
    BigInt(card ? -row.signedAmount : row.signedAmount);
  let balance = opening === undefined ? undefined : BigInt(opening);
  let discrepancies = 0;
  for (const row of ordered) {
    if (balance !== undefined) balance += delta(row);
    if (row.runningBalance === undefined) continue;
    if (balance !== undefined && balance !== BigInt(row.runningBalance)) {
      discrepancies++;
      row.warnings.push("Running balance differs from calculated balance.");
    }
    balance = BigInt(row.runningBalance);
  }
  if (discrepancies)
    summary.warnings.push(
      "Running balances disagree on " +
        discrepancies +
        " row(s). Confirm the mapped fields and transaction order.",
    );
  if (
    closing !== undefined &&
    balance !== undefined &&
    balance !== BigInt(closing)
  )
    summary.warnings.push(
      "The closing balance differs from the calculated balance.",
    );
  if (
    opening !== undefined &&
    closing !== undefined &&
    BigInt(opening) + ordered.reduce((total, row) => total + delta(row), 0n) !==
      BigInt(closing)
  )
    summary.warnings.push(
      "Opening and closing balances do not reconcile with the extracted transactions.",
    );
  return { rows: accepted, summary };
}
