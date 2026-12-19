import { detectColumns } from "./columns.js";
import { z } from "zod";
import { dateSchema, MAX_MONEY } from "../finance/domain.js";
import { normalize } from "../../../frontend/src/features/statement-import/statement-text.js";
import type { ExtractedRow } from "../../../frontend/src/features/statement-import/statement-fixtures.js";
import {
  mappingFields,
  type ExtractionSummary,
  type MappingField,
  type PdfLayout,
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

export const mappingSchema = z.strictObject({
  sheet: z
    .number()
    .int()
    .min(0)
    .max(maxSheets - 1),
  header: z.number().int().min(1).max(1_048_576),
  firstRow: z.number().int().min(2).max(2000).optional(),
  lastRow: z.number().int().min(2).max(2000).optional(),
  dateOrder: z.enum(["unambiguous", "day-first", "month-first"]),
  columns: z.partialRecord(
    z.enum(mappingFields),
    z
      .number()
      .int()
      .min(0)
      .max(maxColumns - 1),
  ),
  corrections: z
    .array(
      z.strictObject({
        row: z.number().int().min(1).max(1_048_576),
        date: dateSchema,
        description: z.string().trim().min(1).max(500),
        amount: z.string().trim().min(1).max(32),
        direction: z.enum(["debit", "credit"]),
      }),
    )
    .max(2000)
    .optional(),
});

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
        source: row.source,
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
  if (mapping.firstRow !== undefined || mapping.lastRow !== undefined) {
    const min = mapping.firstRow ?? mapping.header + 1;
    const max = mapping.lastRow ?? table.rows.at(-1)!.number;
    if (
      !table.rows.some((row) => row.source) ||
      min <= mapping.header ||
      max < min ||
      max > table.rows.at(-1)!.number
    )
      throw new StatementError(
        "Choose a valid PDF row range after the header.",
      );
  }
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
  new StatementError(
    "Enter a valid date. Check the statement period for two-digit years.",
  );
const printedEmpty = (value: string) =>
  /^(?:[-–—]+|N\/?A)?$/iu.test(value.trim());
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
  statementYear?: number,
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
  function yearOf(printed: string) {
    if (printed.length === 4) return Number(printed);
    if (statementYear !== undefined) {
      const candidates = [statementYear, statementYear - 1, statementYear + 1];
      const year = candidates.find((value) => value % 100 === Number(printed));
      if (year !== undefined) return year;
    }
    throw dateIssue();
  }
  const named =
    /^(\d{1,2})(?:[-/.]|\s+)([A-Za-z]{3,9})(?:[-/.]|\s+)(\d{4}|\d{2})$/.exec(
      text,
    );
  if (named)
    return iso(
      yearOf(named[3]!),
      months.indexOf(named[2]!.slice(0, 3).toLowerCase()) + 1,
      Number(named[1]),
    );
  const numbered = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})$/.exec(text);
  if (!numbered) throw dateIssue();
  const first = Number(numbered[1]),
    second = Number(numbered[3]),
    year = yearOf(numbered[4]!);
  if (order === "day-first") return iso(year, second, first);
  if (order === "month-first") return iso(year, first, second);
  if (first > 12 || first === second) return iso(year, second, first);
  if (second > 12) return iso(year, first, second);
  throw new StatementError(
    "This date is ambiguous. Choose day-first or month-first.",
  );
}

export function money(text: string, indicator?: string) {
  let value = text
    .trim()
    .replace(/^(?:INR\b|Rs\.?|₹)\s*/i, "")
    .replace(/^−/u, "-");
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
    explicitDirection: Boolean(marker || sign || paren),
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
  options: { period?: string; pdf?: PdfLayout } = {},
) {
  const table = tables[mapping.sheet];
  validateMapping(table, mapping);
  const columns = mapping.columns;
  const statementYear = options.period
    ? Number(options.period.slice(0, 4))
    : undefined;
  const pdf = options.pdf;
  const corrections = new Map(
    mapping.corrections?.map((entry) => [entry.row, entry]),
  );
  if (corrections.size !== (mapping.corrections?.length ?? 0))
    throw new StatementError("Provide one correction per source row.");
  const accepted: NormalizedRow[] = [];
  const summary: ExtractionSummary = {
    extracted: 0,
    rejected: [],
    warnings: [],
  };
  if (table.rows.some((row) => row.source?.method === "ocr"))
    summary.warnings.push(
      "Scanned rows were read by OCR. Compare each selected row with the original PDF before posting.",
    );
  const ocrWarnings = summary.warnings.length;
  if (mapping.firstRow !== undefined || mapping.lastRow !== undefined)
    summary.warnings.push(
      "A manual PDF row range was selected. Verify which rows were excluded before posting.",
    );
  let opening: number | undefined, closing: number | undefined;
  let excludedByMapping = 0;
  const rawCell = (row: Table["rows"][number], key: MappingField) =>
    row.cells[columns[key] ?? -1];
  const dateOrders = new Set<string>();
  if (pdf && mapping.dateOrder === "unambiguous")
    for (const row of table.rows) {
      const pieces = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/u.exec(
        rawCell(row, "date")?.text.trim() ?? "",
      );
      if (pieces && Number(pieces[1]) > 12 && Number(pieces[2]) <= 12)
        dateOrders.add("day-first");
      if (pieces && Number(pieces[2]) > 12 && Number(pieces[1]) <= 12)
        dateOrders.add("month-first");
    }
  const dateOrder =
    dateOrders.size === 1
      ? (dateOrders.values().next().value as "day-first" | "month-first")
      : mapping.dateOrder;
  const signedHeader = /\bsigned\b/iu.test(
    table.rows.find((row) => row.number === mapping.header)?.cells[
      columns.amount ?? -1
    ]?.text ?? "",
  );
  const signedValues =
    columns.amount !== undefined &&
    columns.indicator === undefined &&
    table.rows.some((row) =>
      /^[−-]/u.test(rawCell(row, "amount")?.text.trim() ?? ""),
    );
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
        if (balanceCell?.kind && balanceCell.kind !== "number")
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
    if (row.number <= mapping.header) continue;
    if (
      (mapping.firstRow !== undefined && row.number < mapping.firstRow) ||
      (mapping.lastRow !== undefined && row.number > mapping.lastRow)
    ) {
      excludedByMapping++;
      continue;
    }
    summary.extracted++;
    const rowId = row.source
      ? `page-${row.source.page}-line-${row.source.line}-${row.source.method}`
      : `sheet-${mapping.sheet + 1}-row-${row.number}`;
    const raw = Object.fromEntries(
      mappingFields.flatMap((key) => {
        const value = rawCell(row, key);
        return value && value.kind !== "formula" ? [[key, value.text]] : [];
      }),
    );
    const currency = rawCell(row, "currency")?.text.trim().toUpperCase() ?? "";
    const inr =
      (columns.currency === undefined || Boolean(currency)) &&
      (!currency || currency === "INR" || currency === "₹");
    const formula = Object.values(columns).some(
      (slot) => row.cells[slot]?.kind === "formula",
    );
    const append = ({
      date,
      valueDate,
      description,
      reference,
      runningBalance,
      signedAmount,
      corrected,
    }: {
      date: string;
      valueDate?: string;
      description: string;
      reference?: string;
      runningBalance?: number;
      signedAmount: number;
      corrected?: boolean;
    }) => {
      const direction = signedAmount < 0 ? "debit" : "credit";
      accepted.push({
        rowId,
        sourceRow: row.number,
        source: row.source,
        raw,
        corrected,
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
    };
    try {
      if (!inr)
        throw new StatementError("This import supports INR statements only.");
      if (row.issue) throw new StatementError(row.issue);
      if (formula)
        throw new StatementError(
          "Mapped fields cannot use formulas. Cached values were ignored.",
        );
      const cell = (field: MappingField): Cell => {
        const index = columns[field];
        const value = index === undefined ? undefined : row.cells[index];
        if (value?.kind === "error")
          throw new StatementError(
            "A mapped spreadsheet cell has an unsupported value.",
          );
        if (value?.kind === "uncertain")
          throw new StatementError(
            "OCR could not verify a mapped field. Compare and correct it from the original statement.",
          );
        return value ?? { text: "" };
      };
      const description = cell("description").text;
      if (!description.trim() || description.length > 500)
        throw new StatementError(
          "Enter a description between 1 and 500 characters.",
        );
      cell("currency");
      const date = statementDate(
        cell("date"),
        dateOrder,
        table.epoch1904,
        statementYear,
      );
      const optionalIssues: string[] = [];
      function optional<T>(field: MappingField, read: (value: Cell) => T) {
        try {
          const value = cell(field);
          return printedEmpty(value.text) ? undefined : read(value);
        } catch (error) {
          if (!(error instanceof StatementError)) throw error;
          optionalIssues.push(field);
        }
      }
      const valueDate = optional("valueDate", (value) =>
        statementDate(value, dateOrder, table.epoch1904, statementYear),
      );
      const runningBalance = optional(
        "balance",
        (value) => money(value.text).paise,
      );
      const reference = optional("reference", (value) => {
        if (value.text.trim().length > 160)
          throw new StatementError("Reference is too long.");
        return value.text.trim();
      });
      let signedAmount: number;
      if (columns.amount !== undefined) {
        const amount = money(cell("amount").text, cell("indicator").text);
        if (!amount.explicitDirection && !signedHeader && !signedValues)
          throw new StatementError(
            "The transaction direction is ambiguous. Check the debit or credit movement in the original statement.",
          );
        signedAmount = amount.paise;
      } else {
        const rawDebit = cell("debit").text.trim(),
          rawCredit = cell("credit").text.trim();
        const debit = printedEmpty(rawDebit) ? undefined : money(rawDebit);
        const credit = printedEmpty(rawCredit) ? undefined : money(rawCredit);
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
      append({
        date,
        valueDate,
        description,
        reference,
        runningBalance,
        signedAmount,
      });
      if (optionalIssues.length)
        accepted
          .at(-1)!
          .warnings.push(
            "Could not verify optional fields: " +
              optionalIssues.join(", ") +
              ".",
          );
    } catch (error) {
      if (!(error instanceof StatementError)) throw error;
      const correctable = inr && !formula;
      const correction = corrections.get(row.number);
      if (correction && correctable) {
        const amount = money(correction.amount);
        if (amount.paise <= 0 || amount.explicitDirection)
          throw new StatementError(
            "Enter a positive INR amount and choose its direction separately for row " +
              row.number +
              ".",
          );
        const ref = rawCell(row, "reference");
        const reference =
          ref &&
          ref.kind === undefined &&
          !printedEmpty(ref.text) &&
          ref.text.trim().length <= 160
            ? ref.text.trim()
            : undefined;
        append({
          date: correction.date,
          description: correction.description,
          reference,
          signedAmount:
            correction.direction === "debit" ? -amount.paise : amount.paise,
          corrected: true,
        });
        corrections.delete(row.number);
        continue;
      }
      summary.rejected.push({
        row: row.number,
        rowId,
        message: error.message,
        source: row.source,
        raw,
        correctable,
      });
    }
  }
  if (corrections.size)
    throw new StatementError(
      "Corrections must refer to unresolved rows in the selected mapping.",
    );
  if (accepted.some((row) => row.corrected))
    summary.warnings.push(
      "Review the user-corrected candidates against the original statement before posting.",
    );
  const delta = (row: NormalizedRow) =>
    BigInt(card ? -row.signedAmount : row.signedAmount);
  function transitions(rows: NormalizedRow[]) {
    let balance = opening === undefined ? undefined : BigInt(opening);
    const discrepancies: NormalizedRow[] = [];
    for (const row of rows) {
      if (balance !== undefined) balance += delta(row);
      if (row.runningBalance === undefined) continue;
      const reported = BigInt(row.runningBalance);
      if (balance !== undefined && balance !== reported)
        discrepancies.push(row);
      balance = reported;
    }
    return {
      discrepancies,
      closingMismatch:
        closing !== undefined &&
        balance !== undefined &&
        balance !== BigInt(closing),
    };
  }
  const firstDate = accepted[0]?.date;
  const lastDate = accepted.at(-1)?.date;
  const reverse =
    firstDate !== undefined && lastDate !== undefined && lastDate < firstDate;
  let ordered = reverse ? [...accepted].reverse() : accepted;
  let running = transitions(ordered);
  if (
    !reverse &&
    accepted.length > 1 &&
    accepted.every((row) => row.date === firstDate)
  ) {
    const reversed = [...accepted].reverse();
    const alternative = transitions(reversed);
    if (
      alternative.discrepancies.length + Number(alternative.closingMismatch) <
      running.discrepancies.length + Number(running.closingMismatch)
    ) {
      ordered = reversed;
      running = alternative;
    }
  }
  if (
    ordered.some(
      (row, index) => index > 0 && row.date < ordered[index - 1]!.date,
    )
  )
    summary.warnings.push(
      "Statement dates are out of sequence. Review the running balance order.",
    );
  const discrepancies = running.discrepancies.length;
  for (const row of running.discrepancies)
    row.warnings.push("Running balance differs from calculated balance.");
  if (discrepancies)
    summary.warnings.push(
      "Running balances disagree on " +
        discrepancies +
        " row(s). Confirm the mapped fields and transaction order.",
    );
  if (running.closingMismatch)
    summary.warnings.push(
      "The closing balance differs from the calculated balance.",
    );
  const balanceMismatch =
    opening !== undefined &&
    closing !== undefined &&
    BigInt(opening) + ordered.reduce((total, row) => total + delta(row), 0n) !==
      BigInt(closing);
  if (balanceMismatch)
    summary.warnings.push(
      "Opening and closing balances do not reconcile with the extracted transactions.",
    );
  if (pdf) {
    const declaredCount = pdf.declaredCount;
    const countMismatch =
      pdf.conflictingCounts ||
      (declaredCount !== undefined && declaredCount !== accepted.length);
    const total = (key: "debit" | "credit") =>
      accepted.reduce((sum, row) => sum + BigInt(row[key]), 0n);
    const debit = total("debit"),
      credit = total("credit");
    function declared(kind: "debit" | "credit") {
      const text = pdf?.declaredTotals?.[kind];
      if (!text) return undefined;
      try {
        return Math.abs(money(text).paise);
      } catch (error) {
        if (!(error instanceof StatementError)) throw error;
        summary.warnings.push(
          "A stated transaction total could not be verified.",
        );
      }
    }
    const declaredDebit = declared("debit"),
      declaredCredit = declared("credit");
    const totalsMismatch =
      pdf.conflictingTotals ||
      (declaredDebit !== undefined && BigInt(declaredDebit) !== debit) ||
      (declaredCredit !== undefined && BigInt(declaredCredit) !== credit);
    const mismatch =
      countMismatch ||
      totalsMismatch ||
      discrepancies > 0 ||
      balanceMismatch ||
      running.closingMismatch;
    if (countMismatch)
      summary.warnings.push(
        "The declared transaction count does not match the verified rows.",
      );
    if (totalsMismatch)
      summary.warnings.push(
        "The extracted debit or credit totals do not match the stated totals.",
      );
    if (pdf.diagnostics?.unparsed.length)
      summary.warnings.push(
        "Some PDF source regions could not be assigned to a transaction. Check the original statement before posting.",
      );
    if (
      debit > BigInt(Number.MAX_SAFE_INTEGER) ||
      credit > BigInt(Number.MAX_SAFE_INTEGER)
    )
      throw new StatementError(
        "The statement totals exceed the supported paise range.",
      );
    summary.completeness = {
      status: mismatch
        ? "mismatch"
        : !summary.rejected.length &&
            summary.warnings.length === ocrWarnings &&
            !excludedByMapping &&
            !pdf.omittedPages.length &&
            !pdf.diagnostics?.unparsed.length &&
            !accepted.some((row) => row.warnings.length || row.corrected) &&
            ((declaredDebit !== undefined && declaredCredit !== undefined) ||
              (opening !== undefined && closing !== undefined))
          ? "reconciled"
          : "unverified",
      normalized: accepted.length,
      excludedByMapping,
      balanceDiscrepancies: discrepancies,
      declaredCount,
      declaredDebit,
      declaredCredit,
      debit: Number(debit),
      credit: Number(credit),
    };
  }
  if (pdf) {
    for (const { date } of accepted) {
      const range = summary.dateRange;
      if (!range) summary.dateRange = { from: date, through: date };
      else {
        if (date < range.from) range.from = date;
        if (date > range.through) range.through = date;
      }
    }
  }
  if (pdf?.printedPeriod) {
    try {
      const from = statementDate(
        { text: pdf.printedPeriod.from },
        dateOrder,
        false,
        statementYear,
      );
      const through = statementDate(
        { text: pdf.printedPeriod.through },
        dateOrder,
        false,
        statementYear,
      );
      if (from <= through) {
        summary.statementPeriod = { from, through };
        const observed = summary.dateRange;
        if (observed && (observed.from < from || observed.through > through)) {
          summary.warnings.push(
            "Some posting dates fall outside the printed statement period. Check those rows against the PDF.",
          );
          if (summary.completeness) summary.completeness.status = "mismatch";
        }
      }
    } catch (error) {
      if (!(error instanceof StatementError)) throw error;
    }
  }
  return { rows: accepted, summary };
}
