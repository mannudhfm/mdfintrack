import { expect, it } from "vitest";
import {
  normalizeTable,
  previewTables,
} from "../../src/statements/normalize.js";
import { extractPdf } from "../../src/statements/pdf-extract.js";
import { readPdfLimits } from "../../src/statements/pdf-limits.js";
import { parsePdfLayout } from "../../src/statements/pdf-layout.js";
import {
  changingLayoutStatement,
  fictionalPdfPassword,
  pdfStatement,
  wrappedHeadingStatement,
} from "../support/pdf-statements.js";

const controller = () => new AbortController().signal;
const progress = () => {};

it(
  "reads all 61 rows under the wrapped seven-column statement heading",
  { timeout: 35_000 },
  async () => {
    const fixture = wrappedHeadingStatement(true);
    const result = await extractPdf(
      await fixture.file,
      undefined,
      controller(),
      progress,
    );
    if (result.kind !== "ready") throw new Error(JSON.stringify(result));
    const preview = previewTables(result.tables)[0]!;
    expect(preview.rowCount).toBe(62);
    expect(preview.mapping.columns).toEqual({
      date: 1,
      reference: 2,
      description: 3,
      debit: 4,
      credit: 5,
      balance: 6,
    });
    expect(result.layout).toMatchObject({
      institutionHint: "ICICI",
      accountLastFour: "3456",
      omittedPages: [],
    });
    expect(
      result.layout.diagnostics?.pages.map(({ candidates }) => candidates),
    ).toEqual([13, 13, 13, 13, 9]);
    const { rows, summary } = normalizeTable(
      result.tables,
      preview.mapping,
      false,
      { period: "2026-11", pdf: result.layout },
    );
    expect(summary.rejected).toEqual([]);
    expect(summary.dateRange).toEqual({
      from: "2026-11-25",
      through: "2026-12-09",
    });
    expect(summary.completeness).toMatchObject({
      status: "reconciled",
      normalized: 61,
      declaredCount: 61,
      balanceDiscrepancies: 0,
    });
    expect(
      rows.map(
        ({ date, description, signedAmount, runningBalance, reference }) => ({
          date,
          description,
          signedAmount,
          runningBalance,
          reference,
        }),
      ),
    ).toEqual(fixture.expected);
  },
);

it("keeps financial reconciliation unverified when only the statement count matches", () => {
  const tables = [
    {
      name: "Fictional statement",
      rows: [
        {
          number: 1,
          cells: [{ text: "Date" }, { text: "Description" }, { text: "Debit" }],
        },
        {
          number: 2,
          cells: [
            { text: "2026-11-01" },
            { text: "Fictional purchase" },
            { text: "10.00" },
          ],
        },
      ],
    },
  ];
  const pdf = {
    parser: "generic-pdf-table/v1",
    pages: 1,
    ocrPages: [],
    omittedPages: [],
    declaredCount: 1,
  };
  const mapping = previewTables(tables)[0]!.mapping;
  const countOnly = normalizeTable(tables, mapping, false, { pdf });
  expect(countOnly.summary.completeness).toMatchObject({
    status: "unverified",
    normalized: 1,
    declaredCount: 1,
    debit: 1000,
  });
  const withTotals = normalizeTable(tables, mapping, false, {
    pdf: { ...pdf, declaredTotals: { debit: "10.00", credit: "0.00" } },
  });
  expect(withTotals.summary.completeness?.status).toBe("reconciled");
});

it.each([false, true])(
  "accounts for all 61 movements on changing PDF layouts (newest first: %s)",
  { timeout: 35_000 },
  async (newestFirst) => {
    const fixture = changingLayoutStatement(newestFirst);
    const result = await extractPdf(
      await fixture.file,
      undefined,
      controller(),
      progress,
    );
    if (result.kind !== "ready") throw new Error(JSON.stringify(result));
    const { rows, summary } = normalizeTable(
      result.tables,
      previewTables(result.tables)[0]!.mapping,
      false,
      { period: "2026-11", pdf: result.layout },
    );
    expect(result.layout.omittedPages).toEqual([]);
    expect(
      result.layout.diagnostics?.pages.map((page) => page.candidates),
    ).toEqual([3, 20, 20, 18]);
    expect(result.layout.diagnostics?.unparsed).toEqual([]);
    expect(summary.rejected).toEqual([]);
    expect(summary.completeness).toMatchObject({
      status: "reconciled",
      normalized: 61,
      balanceDiscrepancies: 0,
      debit: 42240,
      credit: 32890,
    });
    expect(
      rows.map(
        ({ date, description, signedAmount, runningBalance, reference }) => ({
          date,
          description,
          signedAmount,
          runningBalance,
          reference: reference ?? "",
        }),
      ),
    ).toEqual(fixture.expected);
    expect(new Set(rows.map(({ rowId }) => rowId)).size).toBe(61);
    expect(rows[2]?.source?.end).toMatchObject({ page: 2 });
  },
);

it("uses ordinal and date columns separately and retains incomplete positioned rows for correction", () => {
  const line = (items: [string, number][], y: number) =>
    items.map(([text, left]) => ({
      text,
      left,
      right: left + text.length * 5,
      y,
      height: 10,
    }));
  const page = {
    number: 1,
    method: "text" as const,
    fragments: [
      ...line(
        [
          ["No.", 40],
          ["Date", 105],
          ["Narration", 255],
          ["Debit", 500],
          ["Credit", 575],
          ["Balance", 650],
        ],
        10,
      ),
      ...line([["Fictional merchant", 255]], 30),
      ...line(
        [
          ["2", 40],
          ["30.11.2026", 105],
          ["12.34", 520],
          ["100.00", 655],
        ],
        40,
      ),
      ...line([["UPI continuation", 255]], 51),
      ...line(
        [
          ["3", 40],
          ["??", 105],
          ["Fictional unclear", 255],
          ["5.00", 590],
          ["105.00", 655],
        ],
        75,
      ),
      ...line([["Total transactions: 2", 40]], 110),
    ],
  };
  const { tables, layout } = parsePdfLayout([page]);
  const mapping = previewTables(tables)[0]!.mapping;
  const review = normalizeTable(tables, mapping, false, {
    pdf: layout,
    period: "2026-11",
  });
  expect(review.rows[0]).toMatchObject({
    date: "2026-11-30",
    description: "Fictional merchant UPI continuation",
    signedAmount: -1234,
    source: { page: 1, line: 3 },
  });
  const [unresolved] = review.summary.rejected;
  expect(unresolved).toMatchObject({
    correctable: true,
    raw: { date: "??", credit: "5.00" },
    source: { page: 1, line: 5 },
  });
  expect(review.summary.completeness?.status).toBe("mismatch");
  const corrected = normalizeTable(
    tables,
    {
      ...mapping,
      corrections: [
        {
          row: unresolved!.row,
          date: "2026-11-30",
          amount: "5.00",
          direction: "credit",
          description: "Fictional unclear",
        },
      ],
    },
    false,
    { pdf: layout, period: "2026-11" },
  );
  expect(corrected.summary.rejected).toEqual([]);
  expect(corrected.rows[1]).toMatchObject({
    rowId: unresolved!.rowId,
    signedAmount: 500,
    corrected: true,
  });
  expect(corrected.summary.completeness?.status).toBe("unverified");
});

it(
  "extracts multi-page tables, repeated headers, references, wrapped descriptions and reverse signed rows",
  { timeout: 25_000 },
  async () => {
    const pages: number[] = [];
    const result = await extractPdf(
      await pdfStatement({ pages: 3, signed: true, reverse: true }),
      undefined,
      controller(),
      (page, _, stage) => {
        if (stage === "text") pages.push(page);
      },
    );
    expect(result).toMatchObject({
      kind: "ready",
      layout: { pages: 3, ocrPages: [], omittedPages: [] },
    });
    if (result.kind !== "ready") throw new Error(JSON.stringify(result));
    const { rows, summary } = normalizeTable(
      result.tables,
      previewTables(result.tables)[0]!.mapping,
      false,
    );
    expect(summary).toEqual({ extracted: 3, rejected: [], warnings: [] });
    expect(pages).toEqual([1, 2, 3]);
    expect(rows[0]).toMatchObject({
      rowId: expect.stringMatching(/^page-1-line-\d+-text$/),
      date: "2026-11-03",
      description: "Fictional Groceries Weekly market",
      reference: "FT202603",
      signedAmount: -1234,
      runningBalance: 21298,
    });
    const range = normalizeTable(
      result.tables,
      {
        ...previewTables(result.tables)[0]!.mapping,
        firstRow: 4,
        lastRow: 4,
      },
      false,
    );
    expect(range.rows).toHaveLength(1);
    expect(range.rows[0]?.date).toBe("2026-11-02");
    expect(range.summary.warnings).toContainEqual(
      expect.stringContaining("manual PDF row range"),
    );
  },
);

it.each([
  {
    name: "requests a password",
    password: undefined,
    expected: { kind: "password", incorrect: false },
  },
  {
    name: "rejects an incorrect password",
    password: "incorrect fictional password",
    expected: { kind: "password", incorrect: true },
  },
  {
    name: "opens with the supplied password",
    password: fictionalPdfPassword,
    expected: { kind: "ready" },
  },
])(
  "$name for a genuinely encrypted PDF",
  { timeout: 35_000 },
  async ({ password, expected }) => {
    const file = await pdfStatement({ password: fictionalPdfPassword });
    const result = await extractPdf(file, password, controller(), progress);
    if (expected.kind === "password") expect(result).toEqual(expected);
    else expect(result).toMatchObject(expected);
  },
);

it(
  "uses local OCR for a scanned page in a mixed statement and keeps text pages as text",
  { timeout: 45_000 },
  async () => {
    const result = await extractPdf(
      await pdfStatement({ pages: 2, scan: "last" }),
      undefined,
      controller(),
      progress,
    );
    expect(result).toMatchObject({
      kind: "ready",
      layout: { pages: 2, ocrPages: [2], omittedPages: [] },
    });
    if (result.kind !== "ready") throw new Error(JSON.stringify(result));
    const { rows, summary } = normalizeTable(
      result.tables,
      previewTables(result.tables)[0]!.mapping,
      false,
    );
    expect(summary.rejected).toEqual([]);
    expect(rows.map((row) => row.amount)).toEqual([1234, 1234]);
    expect(rows[1]?.rowId).toMatch(/^page-2-line-\d+-ocr$/);
    expect(summary.warnings).toEqual([expect.stringContaining("OCR")]);
  },
);

it("rejects low-confidence financial fields even when recognized digits look valid", () => {
  const makeLine = (items: string[], y: number, uncertain = false) =>
    items.map((text, index) => ({
      text,
      left: 45 + index * 140,
      right: 95 + index * 140,
      y,
      height: 10,
      confidence: uncertain && index === 2 ? 70 : 99,
    }));
  const { tables } = parsePdfLayout([
    {
      number: 1,
      method: "ocr",
      fragments: [
        ...makeLine(["Date", "Description", "Debit"], 10),
        ...makeLine(["2026-11-12", "Fictional shop", "78.90"], 25, true),
      ],
    },
  ]);
  const checked = normalizeTable(
    tables,
    previewTables(tables)[0]!.mapping,
    false,
  );
  expect(checked.rows).toEqual([]);
  expect(checked.summary.rejected[0]).toMatchObject({
    message: expect.stringContaining("OCR could not verify"),
    source: { page: 1, line: 2, method: "ocr" },
  });
});

it("recognizes an institution hint independently of the generic layout and rejects declared foreign currency", () => {
  const line = (values: string[], y: number) =>
    values.map((text, index) => ({
      text,
      left: 35 + index * 160,
      right: 120 + index * 160,
      y,
      height: 10,
    }));
  const page = (currency: string) => [
    {
      number: 1,
      method: "text" as const,
      fragments: [
        ...line(["SBI sample header", "Currency: " + currency], 15),
        ...line(["Date", "Description", "Debit"], 35),
        ...line(["2026-11-11", "Fictional purchase", "500.00"], 60),
      ],
    },
  ];
  expect(parsePdfLayout(page("INR")).layout).toMatchObject({
    parser: "generic-pdf-table/v1",
    institutionHint: "SBI",
  });
  expect(() => parsePdfLayout(page("USD"))).toThrow("supports INR");
});

it(
  "terminates canceled and timed-out parser and OCR jobs",
  { timeout: 45_000 },
  async () => {
    const file = await pdfStatement();
    const abort = new AbortController();
    const cancelled = extractPdf(file, undefined, abort.signal, progress);
    abort.abort();
    expect(await cancelled).toMatchObject({
      kind: "failed",
      issue: expect.stringContaining("canceled"),
    });
    expect(
      await extractPdf(
        file,
        undefined,
        controller(),
        progress,
        readPdfLimits('{"attemptMs":1}'),
      ),
    ).toMatchObject({
      kind: "failed",
      issue: expect.stringContaining("timed out"),
    });
    expect(
      await extractPdf(
        await pdfStatement({ scan: "all" }),
        undefined,
        controller(),
        progress,
        readPdfLimits('{"ocrPageMs":1}'),
      ),
    ).toMatchObject({
      kind: "failed",
      issue: expect.stringContaining("OCR timed out"),
    });
  },
);

it.each([
  {
    title: "damaged",
    file: async () => Buffer.from("%PDF-1.7\ndamaged"),
    issue: "PDF",
  },
  {
    title: "unsupported",
    file: () => pdfStatement({ unsupported: true }),
    issue: "No supported transaction table",
  },
  {
    title: "excessive",
    file: () => pdfStatement({ pages: 21 }),
    issue: "at most 20",
  },
])(
  "rejects a $title PDF document",
  { timeout: 45_000 },
  async ({ file, issue }) => {
    expect(
      await extractPdf(await file(), undefined, controller(), progress),
    ).toMatchObject({
      kind: "failed",
      issue: expect.stringContaining(issue),
    });
  },
);
