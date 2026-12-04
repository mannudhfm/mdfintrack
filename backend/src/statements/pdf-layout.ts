import type {
  PdfLayout,
  PdfSource,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import { detectColumns } from "./columns.js";
import {
  StatementError,
  maxColumns,
  validateTables,
  type Cell,
  type TableRow,
} from "./table.js";

export type Fragment = {
  text: string;
  left: number;
  right: number;
  y: number;
  height: number;
  confidence?: number;
};
export type PdfPage = {
  number: number;
  method: PdfSource["method"];
  fragments: Fragment[];
};

const date =
  /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/. ](?:\d{1,2}|[A-Za-z]{3,9})[-/. ]\d{2,4})\b/u;
const balance = /^(?:opening|closing)\s+balance\b/iu;
const footer =
  /^(?:page\s+\d+(?:\s+of\s+\d+)?\b|end of statement\b|this is a (?:computer|system)[ -]generated\b|(?:page\s+total|total\s+(?:debits?|credits?|withdrawals?|deposits?))\b)/iu;
const hints = [
  ["HDFC", /\bHDFC BANK\b/iu],
  ["ICICI", /\bICICI BANK\b/iu],
  ["SBI", /\b(?:STATE BANK OF INDIA|SBI)\b/iu],
  ["Axis", /\bAXIS BANK\b/iu],
  ["Kotak", /\bKOTAK MAHINDRA\b/iu],
  ["IDFC FIRST", /\bIDFC FIRST BANK\b/iu],
  ["Federal Bank", /\bFEDERAL BANK\b/iu],
] as const;

function join(fragments: Fragment[]) {
  return fragments.map((fragment) => fragment.text).join(" ");
}

function lines(page: PdfPage) {
  const groups: Fragment[][] = [];
  for (const fragment of [...page.fragments].sort((a, b) => a.y - b.y)) {
    const last = groups.at(-1);
    if (
      last &&
      Math.abs(fragment.y - last[0]!.y) <=
        Math.max(2, Math.min(7, fragment.height * 0.45))
    )
      last.push(fragment);
    else groups.push([fragment]);
  }
  return groups.map((line) => line.sort((a, b) => a.left - b.left));
}

function labels(line: Fragment[]) {
  const groups: Fragment[][] = [];
  for (const fragment of line) {
    const last = groups.at(-1);
    if (last && fragment.left - last.at(-1)!.right <= fragment.height * 0.8)
      last.push(fragment);
    else groups.push([fragment]);
  }
  return groups.map((group) => ({
    ...group[0]!,
    right: group.at(-1)!.right,
    text: join(group),
  }));
}

function header(line: Fragment[]) {
  const columns = labels(line);
  const fields = detectColumns(columns);
  return {
    columns,
    fields,
    recognized:
      fields.date !== undefined &&
      fields.description !== undefined &&
      (fields.amount !== undefined ||
        fields.debit !== undefined ||
        fields.credit !== undefined),
  };
}

export function datedLineCount(page: PdfPage) {
  return lines(page).filter((line) => date.test(join(line))).length;
}

function position(line: Fragment[], columns: Fragment[], index: number) {
  const groups = columns.map((): Fragment[] => []);
  for (const fragment of line) {
    // Align text to the nearest header or to the column immediately to its
    // left. The small tolerance covers centered headers and OCR box jitter.
    const next = columns.findIndex((column, slot) => {
      if (slot === 0) return false;
      const previous = columns[slot - 1]!;
      const boundary =
        column.left -
        Math.min(28, Math.max(10, (column.left - previous.right) / 2));
      return fragment.left < boundary;
    });
    const slot = next < 0 ? columns.length - 1 : Math.max(0, next - 1);
    groups[slot]!.push(fragment);
  }
  return groups.map((group, column): Cell => ({
    text: join(group),
    kind:
      column !== index && group.some((part) => (part.confidence ?? 100) < 88)
        ? "uncertain"
        : undefined,
  }));
}

function genericTable(pages: PdfPage[]) {
  const layout: PdfLayout = {
    parser: "generic-pdf-table/v1",
    pages: pages.length,
    ocrPages: pages
      .filter((page) => page.method === "ocr")
      .map((page) => page.number),
    omittedPages: [],
  };
  const rows: TableRow[] = [];
  let canonical: ReturnType<typeof header> | undefined;
  let previous: ReturnType<typeof header> | undefined;
  for (const page of pages) {
    const groups = lines(page);
    const found = groups.findIndex((line) => header(line).recognized);
    const firstDate = groups.findIndex((line) => date.test(join(line)));
    const text = groups
      .slice(0, found < 0 ? Math.min(6, Math.max(0, firstDate)) : found)
      .map(join)
      .join(" ");
    const statedCurrencies = [
      ...text.matchAll(/\bcurrency\s*[:=]\s*([A-Z]{3})\b/gi),
    ];
    if (statedCurrencies.some((entry) => entry[1]?.toUpperCase() !== "INR"))
      throw new StatementError("This import supports INR statements only.");
    layout.institutionHint ??= hints.find(([, pattern]) =>
      pattern.test(text),
    )?.[0];
    const fallback = firstDate > 0 ? header(groups[firstDate - 1]!) : undefined;
    const canMap =
      fallback &&
      fallback.columns.length >= 3 &&
      fallback.columns.length <= maxColumns;
    const local =
      found >= 0
        ? header(groups[found]!)
        : (previous ?? (canMap ? fallback : undefined));
    if (!local || firstDate < 0 || local.columns.length > maxColumns) {
      layout.omittedPages.push(page.number);
      continue;
    }
    canonical ??= local;
    if (!rows.length)
      rows.push({
        number: 1,
        cells: canonical.columns.map(({ text }) => ({ text })),
      });
    const known = canonical.recognized && local.recognized;
    if (!known && local.columns.length !== canonical.columns.length) {
      layout.omittedPages.push(page.number);
      continue;
    }
    const fields = Object.entries(canonical.fields) as [
      keyof typeof canonical.fields,
      number,
    ][];
    // Do not reconcile or post a differently shaped page by guessing at a
    // missing payment column or running balance.
    if (
      known &&
      (fields.length !== Object.keys(local.fields).length ||
        fields.some(([field]) => local.fields[field] === undefined))
    ) {
      layout.omittedPages.push(page.number);
      continue;
    }
    previous = local;
    let last: TableRow | undefined;
    for (const [index, line] of groups.entries()) {
      const label = join(line);
      if (index === found || footer.test(label) || header(line).recognized) {
        last = undefined;
        continue;
      }
      const cells = position(
        line,
        local.columns,
        local.fields.description ?? -1,
      );
      const mapped = known
        ? canonical.columns.map((_, slot) => {
            const field = fields.find(
              ([, canonicalSlot]) => canonicalSlot === slot,
            )?.[0];
            if (field) return cells[local.fields[field]!]!;
            const matchingLabel = local.columns.findIndex(
              (column) => column.text === canonical!.columns[slot]!.text,
            );
            return cells[matchingLabel] ?? { text: "" };
          })
        : cells;
      const isDate = date.test(label);
      const isBalance =
        balance.test(label) || mapped.some((cell) => balance.test(cell.text));
      if (!isDate && !isBalance) {
        if (index < firstDate || !last) continue;
        const desc = canonical.fields.description;
        if (
          desc !== undefined &&
          mapped[desc]?.text &&
          mapped.every((cell, slot) => slot === desc || !cell.text)
        ) {
          last.cells[desc]!.text += " " + mapped[desc]!.text;
          continue;
        }
        // Keep potentially misread posting rows visible as rejected rows.
        if (mapped.filter((cell) => cell.text).length < 2) continue;
      }
      last = {
        number: rows.length + 1,
        source: { page: page.number, line: index + 1, method: page.method },
        cells: mapped,
      };
      rows.push(last);
    }
  }
  if (rows.length <= 1)
    throw new StatementError(
      "No supported transaction table was found. Try a clearer PDF or export CSV/XLSX from your bank.",
    );
  return {
    layout,
    tables: validateTables([{ name: "PDF transactions", rows }]),
  };
}

export const pdfParsers = [
  {
    id: "generic-pdf-table",
    version: 1,
    format: "pdf",
    extract: genericTable,
  },
] as const;

export function parsePdfLayout(pages: PdfPage[]) {
  return pdfParsers[0].extract(pages);
}
