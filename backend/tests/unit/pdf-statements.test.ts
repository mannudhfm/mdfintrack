import { expect, it } from "vitest";
import {
  normalizeTable,
  previewTables,
} from "../../src/statements/normalize.js";
import { extractPdf } from "../../src/statements/pdf-extract.js";
import { readPdfLimits } from "../../src/statements/pdf-limits.js";
import { parsePdfLayout } from "../../src/statements/pdf-layout.js";
import {
  fictionalPdfPassword,
  pdfStatement,
} from "../support/pdf-statements.js";

const controller = () => new AbortController().signal;
const progress = () => {};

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
