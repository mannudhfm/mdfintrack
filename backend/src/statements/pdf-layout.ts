import type {
  PdfLayout,
  PdfRegion,
  PdfSource,
  MappingField,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import { mappingFields } from "../../../frontend/src/features/statement-import/upload-contract.js";
import { normalize } from "../../../frontend/src/features/statement-import/statement-text.js";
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
  textItems?: number;
  ocrAttempted?: boolean;
};

const date =
  /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/. ](?:\d{1,2}|[A-Za-z]{3,9})[-/. ]\d{2,4})\b/u;
const periodDate = String.raw`(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/. ](?:\d{1,2}|[A-Za-z]{3,9})[-/. ]\d{2,4})`;
const periodPattern = new RegExp(
  String.raw`\b(?:statement (?:period|from)|period from)\s*[:=]?\s*(?:from\s+)?(${periodDate})\s+(?:to|through|-)\s+(${periodDate})\b`,
  "iu",
);
const balance = /^(?:opening|closing)\s+balance\b/iu;
const footer =
  /^(?:page\s+\d+(?:\s+of\s+\d+)?\b|end of statement\b|this is a (?:computer|system)[ -]generated\b|(?:page\s+total|total\s+(?:debits?|credits?|withdrawals?|deposits?)|(?:balance\s+)?(?:carried|brought)\s+forward)\b)/iu;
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

function headerFromColumns(columns: Fragment[]) {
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

const header = (line: Fragment[]) => headerFromColumns(labels(line));
type Header = ReturnType<typeof header>;
const ordinal = /^(?:(?:s|sr|serial) (?:no|number)|no)$/u;

function wrappedHeader(bands: Fragment[][]) {
  const columns = labels(bands[0]!);
  for (const band of bands.slice(1)) {
    const available = new Set(columns);
    for (const label of labels(band)) {
      const column = columns.find(
        (item) =>
          available.has(item) &&
          item.left < label.right &&
          label.left < item.right,
      );
      if (!column) {
        columns.push(label);
        continue;
      }
      available.delete(column);
      column.text += " " + label.text;
      column.left = Math.min(column.left, label.left);
      column.right = Math.max(column.right, label.right);
    }
  }
  columns.sort((a, b) => a.left - b.left);
  const result = headerFromColumns(columns);
  const mapped = new Set(Object.values(result.fields));
  return result.recognized &&
    columns.every(
      (column, index) =>
        mapped.has(index) || ordinal.test(normalize(column.text)),
    )
    ? result
    : undefined;
}

function pageHeadings(groups: Fragment[][]) {
  const headings = new Map<number, Header>();
  const continued = new Set<number>();
  for (const [index, line] of groups.entries()) {
    if (
      continued.has(index) ||
      !line.some((part) =>
        /\b(?:date|dt|transaction|withdrawal|deposit|balance)\b/iu.test(
          part.text,
        ),
      )
    )
      continue;
    const single = header(line);
    let best = single.recognized ? single : undefined;
    let bestSpan = 1;
    if (!dated(line)) {
      for (let span = 2; span <= 3; span++) {
        const next = groups[index + span - 1];
        if (
          !next ||
          dated(next) ||
          next[0]!.y - line[0]!.y >
            Math.max(line[0]!.height, next[0]!.height) * 2.2
        )
          break;
        const candidate = wrappedHeader(groups.slice(index, index + span));
        if (
          candidate &&
          (!best ||
            Object.keys(candidate.fields).length >=
              Object.keys(best.fields).length)
        ) {
          best = candidate;
          bestSpan = span;
        }
      }
    }
    if (!best) continue;
    headings.set(index, best);
    for (let offset = 1; offset < bestSpan; offset++)
      continued.add(index + offset);
  }
  return { headings, continued };
}

export function datedLineCount(page: PdfPage) {
  return lines(page).filter(dated).length;
}

function dated(line: Fragment[]) {
  return (
    line.some((part) => date.test(part.text)) ||
    date.test(join(line).replace(/^\d{1,5}\s+/u, ""))
  );
}

function position(line: Fragment[], { columns, fields }: Header) {
  const groups = columns.map((): Fragment[] => []);
  // Centered headings in this seven-column layout sit well to the right of
  // left-aligned narration. Right-aligned numbers use the financial bands.
  const ordinalLayout =
    columns.length === 7 &&
    ordinal.test(normalize(columns[0]!.text)) &&
    fields.date === 1 &&
    fields.reference === 2 &&
    fields.description === 3 &&
    fields.debit === 4 &&
    fields.credit === 5 &&
    fields.balance === 6;
  for (const fragment of line) {
    if (ordinalLayout) {
      const withdrawal = columns[4]!,
        deposit = columns[5]!,
        balance = columns[6]!;
      const moneyStart = withdrawal.left - withdrawal.height;
      const middle = (fragment.left + fragment.right) / 2;
      if (
        middle >= moneyStart &&
        /^\(?[+−-]?[\d,.]+\)?(?:\s*(?:DR|CR))?$/iu.test(fragment.text)
      ) {
        const creditStart = (withdrawal.right + deposit.left) / 2;
        const balanceStart = (deposit.right + balance.left) / 2;
        groups[
          middle >= balanceStart ? 6 : middle >= creditStart ? 5 : 4
        ]!.push(fragment);
        continue;
      }
      if (fragment.left >= columns[2]!.right && fragment.left < moneyStart) {
        groups[3]!.push(fragment);
        continue;
      }
    }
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
      column !== fields.description &&
      group.some((part) => (part.confidence ?? 100) < 88)
        ? "uncertain"
        : undefined,
  }));
}

const financialFields = [
  "debit",
  "credit",
  "amount",
  "balance",
  "indicator",
] as const;
const dateColumns = (fields: Header["fields"]) => [
  fields.date,
  fields.valueDate,
];

function sourceOf(page: PdfPage, index: number, line: Fragment[]): PdfSource {
  return {
    page: page.number,
    line: index + 1,
    method: page.method,
    bounds: [
      line[0]!.left,
      Math.min(...line.map((part) => part.y - part.height)),
      Math.max(...line.map((part) => part.right)),
      Math.max(...line.map((part) => part.y)),
    ].map(Math.round) as NonNullable<PdfSource["bounds"]>,
  };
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
  const diagnostics: NonNullable<PdfLayout["diagnostics"]> = {
    pages: [],
    unparsed: [],
  };
  layout.diagnostics = diagnostics;
  const rows: TableRow[] = [];
  const analyzed = pages.map((page) => {
    const groups = lines(page);
    return {
      page,
      groups,
      ...pageHeadings(groups),
      firstDate: groups.findIndex(dated),
    };
  });
  const recognized = analyzed.flatMap(({ headings }) => [...headings.values()]);
  const canonical = recognized[0];
  // Keep the first layout's column order and add fields encountered later in
  // compatible regions. Optional columns may be absent on any page.
  const schema: { text: string; field?: MappingField }[] = canonical
    ? canonical.columns.map(({ text }, slot) => ({
        text,
        field: mappingFields.find((key) => canonical.fields[key] === slot),
      }))
    : [];
  const sameAmounts = (candidate: Header) =>
    (candidate.fields.amount !== undefined) ===
    (canonical?.fields.amount !== undefined);
  if (canonical)
    for (const candidate of recognized.filter(sameAmounts))
      for (const field of mappingFields) {
        const slot = candidate.fields[field];
        if (slot !== undefined && !schema.some((item) => item.field === field))
          schema.push({ text: candidate.columns[slot]!.text, field });
      }
  let previous: Header | undefined;
  let continuation: TableRow | undefined;
  let wraps = 0;
  function unparsed(region: PdfRegion) {
    const previous = diagnostics.unparsed.at(-1);
    if (
      previous?.page === region.page &&
      previous.reason === region.reason &&
      previous.lastLine + 1 === region.firstLine
    ) {
      previous.lastLine = region.lastLine;
    } else if (diagnostics.unparsed.length < 200)
      diagnostics.unparsed.push(region);
  }
  const accountSuffixes = new Set<string>();
  const periods = new Map<string, NonNullable<PdfLayout["printedPeriod"]>>();
  for (const { page, groups, headings, continued, firstDate } of analyzed) {
    const found = headings.keys().next().value as number | undefined;
    const text = groups
      .slice(0, found ?? Math.min(6, firstDate < 0 ? 6 : firstDate))
      .map(join)
      .join(" ");
    for (const match of text.matchAll(
      /\b(?:account|a\/c)\s+(?:number|no\.?|ending in)\s*[:#]?\s*([X*•●][X*•● -]{1,48}[0-9]{4}|[0-9]{6,24})\b/giu,
    ))
      accountSuffixes.add(match[1]!.slice(-4));
    const period = periodPattern.exec(text);
    if (period)
      periods.set(period[1] + "|" + period[2], {
        from: period[1]!,
        through: period[2]!,
      });
    const statedCurrencies = [
      ...text.matchAll(/\bcurrency\s*[:=]\s*([A-Z]{3})\b/gi),
    ];
    if (statedCurrencies.some((entry) => entry[1]?.toUpperCase() !== "INR"))
      throw new StatementError("This import supports INR statements only.");
    for (const line of groups) {
      const text = join(line);
      const count =
        /^(?:total (?:number of )?transactions|transaction count)\s*:?\s*(\d{1,6})$/iu.exec(
          text,
        );
      if (count) {
        const value = Number(count[1]);
        if (layout.declaredCount === undefined) layout.declaredCount = value;
        else if (layout.declaredCount !== value)
          layout.conflictingCounts = true;
      }
      const total =
        /^total (debits?|credits?|withdrawals?|deposits?)\s*:?\s+((?:INR|₹|Rs\.?)?\s*[\d,.]+(?:\s+(?:DR|CR))?)$/iu.exec(
          text,
        );
      if (total) {
        const kind = /^(?:debit|withdraw)/iu.test(total[1]!)
          ? "debit"
          : "credit";
        layout.declaredTotals ??= {};
        const previous = layout.declaredTotals[kind];
        if (previous === undefined) layout.declaredTotals[kind] = total[2]!;
        else if (previous !== total[2]) layout.conflictingTotals = true;
      }
    }
    layout.institutionHint ??= hints.find(([, pattern]) =>
      pattern.test(text),
    )?.[0];
    const nearbyHeading =
      firstDate > 0 ? header(groups[firstDate - 1]!) : undefined;
    const geometry = firstDate >= 0 ? labels(groups[firstDate]!) : [];
    // Preserve positioned columns for manual mapping if the table has no
    // recognizable headings, without assigning a direction from their order.
    const fallback: Header | undefined =
      nearbyHeading && nearbyHeading.columns.length >= 3
        ? nearbyHeading
        : geometry.length >= 3
          ? {
              recognized: false,
              fields: {},
              columns: geometry.map((part, index) => ({
                ...part,
                text: `Column ${index + 1}`,
              })),
            }
          : undefined;
    const canMap =
      fallback &&
      fallback.columns.length >= 3 &&
      fallback.columns.length <= maxColumns;
    let local =
      found !== undefined
        ? headings.get(found)
        : (previous ?? (canMap ? fallback : undefined));
    const metrics = {
      page: page.number,
      textItems: page.textItems ?? page.fragments.length,
      ocrAttempted: page.ocrAttempted ?? page.method === "ocr",
      method: page.method,
      tableRegions: headings.size || Number(Boolean(local)),
      candidates: 0,
    };
    diagnostics.pages.push(metrics);
    if (!local || local.columns.length > maxColumns) {
      layout.omittedPages.push(page.number);
      unparsed({
        page: page.number,
        firstLine: 1,
        lastLine: Math.max(1, groups.length),
        reason: groups.length ? "unmapped-layout" : "no-text",
      });
      continuation = undefined;
      continue;
    }
    if (!schema.length)
      schema.push(...local.columns.map(({ text }) => ({ text })));
    if (!rows.length)
      rows.push({
        number: 1,
        cells: schema.map(({ text }) => ({ text })),
      });
    const desc = schema.findIndex(({ field }) => field === "description");
    const reference = schema.findIndex(({ field }) => field === "reference");
    let last = continuation;
    let leading: Cell | undefined;
    let leadingLine: number | undefined;
    let active = found === undefined;
    for (const [index, line] of groups.entries()) {
      if (continued.has(index)) continue;
      const label = join(line);
      const heading = headings.get(index);
      if (heading) {
        local = heading;
        if (active) last = undefined;
        active = true;
        continue;
      }
      if (
        footer.test(label) ||
        /^(?:total (?:number of )?transactions|transaction count)\b/iu.test(
          label,
        )
      ) {
        last = undefined;
        continue;
      }
      const isBalance =
        balance.test(label) || line.some((part) => balance.test(part.text));
      if (!active && !isBalance && !dated(line)) continue;
      const region = local;
      const cells = position(line, region);
      const mapped =
        canonical && region.recognized
          ? schema.map(({ field, text }) => {
              const matchingLabel = field
                ? (region.fields[field] ?? -1)
                : region.columns.findIndex((column) => column.text === text);
              return cells[matchingLabel] ?? { text: "" };
            })
          : cells;
      const isDate =
        dated(line) ||
        dateColumns(local.fields).some(
          (slot) => slot !== undefined && date.test(cells[slot]?.text ?? ""),
        );
      const hasFinancial = financialFields.some((field) => {
        const slot = region.fields[field];
        return slot !== undefined && /\d/u.test(cells[slot]?.text ?? "");
      });
      if (!isDate && !isBalance) {
        const wrap =
          !hasFinancial &&
          mapped.some((cell) => cell.text) &&
          mapped.every(
            (cell, slot) => slot === desc || slot === reference || !cell.text,
          );
        const next = groups[index + 1];
        const gap = next ? next[0]!.y - line[0]!.y : Infinity;
        const lead =
          wrap &&
          mapped[desc]?.text &&
          next &&
          dated(next) &&
          gap > 0 &&
          gap <= line[0]!.height * 1.2;
        if (lead) {
          leading = mapped[desc];
          leadingLine = index + 1;
          continue;
        }
        const lastLine = last?.source?.end?.line ?? last?.source?.line;
        const priorLine = groups[index - 1];
        const nearby =
          last?.source?.page !== page.number ||
          (lastLine === index &&
            priorLine &&
            line[0]!.y - priorLine[0]!.y <=
              Math.max(24, line[0]!.height * 2.5));
        if (wrap && last && nearby && wraps < 6) {
          for (const slot of [desc, reference]) {
            if (slot < 0 || !mapped[slot]?.text || !last.cells[slot]) continue;
            last.cells[slot]!.text = [
              last.cells[slot]!.text,
              mapped[slot]!.text,
            ]
              .filter(Boolean)
              .join(slot === reference ? "" : " ");
          }
          last.source!.end = { page: page.number, line: index + 1 };
          wraps++;
          continue;
        }
        if (!hasFinancial) {
          if (
            index >= (found ?? firstDate) &&
            (last || wrap || mapped.filter((cell) => cell.text).length > 1)
          )
            unparsed({
              page: page.number,
              firstLine: index + 1,
              lastLine: index + 1,
              reason: "unassigned-text",
            });
          continue;
        }
      }
      if (leading && leadingLine === index && desc >= 0 && mapped[desc])
        mapped[desc]!.text = [leading.text, mapped[desc]!.text]
          .filter(Boolean)
          .join(" ");
      leading = undefined;
      leadingLine = undefined;
      const incompatible =
        canonical && region.recognized && !sameAmounts(region);
      const candidate: TableRow = {
        number: rows.length + 1,
        source: sourceOf(page, index, line),
        cells: mapped,
        issue:
          incompatible && !isBalance
            ? "This region uses a different amount layout. Compare and correct this row from the source."
            : undefined,
      };
      rows.push(candidate);
      if (!isBalance) metrics.candidates++;
      last = isBalance ? undefined : candidate;
      wraps = 0;
    }
    previous = local;
    const tail = rows.at(-1);
    continuation =
      tail?.source?.page === page.number &&
      !tail.cells.some((cell) => balance.test(cell.text))
        ? tail
        : undefined;
    if (!metrics.candidates && !groups.length) {
      layout.omittedPages.push(page.number);
      unparsed({
        page: page.number,
        firstLine: 1,
        lastLine: 1,
        reason: "no-text",
      });
    }
  }
  if (periods.size === 1) layout.printedPeriod = periods.values().next().value;
  if (accountSuffixes.size === 1)
    layout.accountLastFour = [...accountSuffixes][0];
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
