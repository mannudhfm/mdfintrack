import { describe, expect, it } from "vitest";
import { extractStatement } from "../../src/statements/extract.js";
import {
  normalizeTable,
  previewTables,
} from "../../src/statements/normalize.js";
import { parseStatement } from "../../src/statements/parsers.js";
import { workbook } from "../support/statements.js";

const csv = (text: string) => parseStatement("csv", Buffer.from(text));

describe("synthetic statement file parsing", () => {
  it("uses dated opening and closing balance rows for reconciliation only", async () => {
    const tables = await csv(
      "Date,Description,Debit,Credit,Balance\n2026-11-13,Opening balance,,100.00,100.00\n2026-11-14,Fictional shop,12.34,,87.66\n2026-11-15,Closing balance,,87.66,87.66",
    );
    const output = normalizeTable(
      tables,
      previewTables(tables)[0]!.mapping,
      false,
    );
    expect(output.rows).toMatchObject([{ sourceRow: 3, signedAmount: -1234 }]);
    expect(output.summary).toEqual({
      extracted: 1,
      rejected: [],
      warnings: [],
    });
  });

  it("detects metadata and headers, preserving quoted descriptions and reconciling reverse order", async () => {
    const tables = await csv(
      '\uFEFFFictional statement\r\nOpening balance,,,,,200000\r\n\r\nDate,Narration,Debit,Credit,Reference,Running Balance\r\n14/11/2026,Refund,,45.67,ref-2,76589.89\r\n13/11/2026,"Cafe, downtown","1,23,455.78",,ref-1,76544.22\r\nClosing balance,,,,,76589.89\r\n',
    );
    const mapping = previewTables(tables)[0]!.mapping;
    expect(mapping.header).toBe(4);
    const output = normalizeTable(tables, mapping, false);
    expect(output.summary).toEqual({
      extracted: 2,
      rejected: [],
      warnings: [],
    });
    expect(output.rows).toMatchObject([
      { date: "2026-11-14", signedAmount: 4567, currency: "INR", sourceRow: 5 },
      {
        description: "Cafe, downtown",
        signedAmount: -12345578,
        runningBalance: 7654422,
        reference: "ref-1",
      },
    ]);
  });

  it.each([";", "\t"])(
    "normalizes signed amounts with explicit dates in %j-delimited files",
    async (delimiter) => {
      const rows = [
        [
          "Date",
          "Details",
          "Amount",
          "DR/CR",
          "Value date",
          "Currency",
          "Balance",
        ],
        [
          "11/12/2026",
          "Fictional shop",
          "INR 1,234.50",
          "DR",
          "2026-12-12",
          "INR",
          "1765.50",
        ],
        ["12/12/2026", "Fictional pay", "100", "CR", "", "INR", "1860.50"],
      ];
      const tables = await csv(
        rows.map((row) => row.join(delimiter)).join("\n"),
      );
      const mapping = previewTables(tables)[0]!.mapping;
      expect(
        normalizeTable(tables, mapping, false).summary.rejected[0]?.message,
      ).toMatch(/ambiguous/i);
      const output = normalizeTable(
        tables,
        { ...mapping, dateOrder: "day-first" },
        false,
      );
      expect(output.rows).toMatchObject([
        {
          date: "2026-12-11",
          valueDate: "2026-12-12",
          debit: 123450,
          credit: 0,
        },
        { date: "2026-12-12", debit: 0, credit: 10000 },
      ]);
      expect(output.summary.warnings).toEqual([
        expect.stringContaining("Running balances disagree"),
      ]);
    },
  );

  it("rejects incorrect manual mappings and invalid or incomplete rows", async () => {
    const tables = await csv(
      "When,What,Out,In,CCY\n2026-02-30,Shop,12,,INR\n2026-11-13,Shop,12.345,,INR\n2026-11-13,Shop,12,2,INR\n2026-11-13,Shop,12,,USD\n2026-11-13,,12,,INR\n2026-11-13,Shop,99999999999999999,,INR",
    );
    const { mapping } = previewTables(tables)[0]!;
    expect(() => normalizeTable(tables, mapping, false)).toThrow(
      /transaction date and description/i,
    );
    const columns = {
      date: 0,
      description: 1,
      debit: 2,
      credit: 3,
      currency: 4,
    };
    expect(() =>
      normalizeTable(
        tables,
        { ...mapping, columns: { ...columns, debit: 1 } },
        false,
      ),
    ).toThrow(/different column/i);
    expect(
      normalizeTable(
        tables,
        { ...mapping, columns },
        false,
      ).summary.rejected.map(({ message }) => message),
    ).toEqual([
      expect.stringMatching(/valid date/i),
      expect.stringMatching(/valid INR amount/i),
      expect.stringMatching(/one consistent/i),
      expect.stringMatching(/INR statements only/i),
      expect.stringMatching(/description/i),
      expect.stringMatching(/supported paise range/i),
    ]);
  });

  it.each([false, true])(
    "reads actual worksheet cells and dates with the 1904 date system set to %s",
    async (epoch1904) => {
      const tables = await parseStatement("xlsx", workbook({ epoch1904 }));
      expect(previewTables(tables).map(({ name }) => name)).toEqual([
        "Summary",
        "Movements",
      ]);
      const output = normalizeTable(
        tables,
        {
          sheet: 1,
          header: 3,
          dateOrder: "unambiguous",
          columns: { date: 0, description: 1, debit: 2 },
        },
        false,
      );
      expect(output.rows).toMatchObject([
        {
          date: "2026-11-13",
          description: "Synthetic shop",
          signedAmount: -1234,
          rowId: "sheet-2-row-4",
        },
      ]);
      expect(output.summary.rejected).toEqual([
        {
          row: 5,
          rowId: "sheet-2-row-5",
          message: expect.stringContaining("Cached values were ignored"),
          raw: { date: "14 Nov 2026", description: "Fictional formula" },
          source: undefined,
          correctable: false,
        },
      ]);
    },
  );

  it("rejects malformed, incorrectly encoded, oversized and excessive-row input", async () => {
    await expect(csv('Date,Details\n"unterminated,12')).rejects.toThrow(
      /valid comma/i,
    );
    await expect(
      parseStatement("csv", Buffer.from([0xff, 0xfe, 0x2c])),
    ).rejects.toThrow(/UTF-8/i);
    await expect(
      csv("Date,Details,Amount\n" + "2026-11-13,Toy shop,1\n".repeat(2001)),
    ).rejects.toThrow(/2,000/i);
    await expect(
      parseStatement("csv", Buffer.alloc(4 * 1024 ** 2 + 1)),
    ).rejects.toThrow(/4 MiB/i);
    await expect(
      parseStatement("xlsx", Buffer.from("Date,Description\n2026-11-13,Shop")),
    ).rejects.toThrow(/valid, unencrypted XLSX/i);
  });

  it("rejects excessive workbook expansion, embedded content and external relationships", async () => {
    await expect(
      parseStatement(
        "xlsx",
        workbook({ extra: { "xl/data.xml": Buffer.alloc(16 * 1024 ** 2) } }),
      ),
    ).rejects.toThrow(/16 MiB/i);
    await expect(
      parseStatement(
        "xlsx",
        workbook({ extra: { "xl/vbaProject.bin": "fixture" } }),
      ),
    ).rejects.toThrow(/macros/i);
    await expect(
      parseStatement(
        "xlsx",
        workbook({
          extra: {
            "xl/worksheets/_rels/sheet2.xml.rels":
              '<Relationships><Relationship TargetMode="External" Target="https://example.test/"/></Relationships>',
          },
        }),
      ),
    ).rejects.toThrow(/external links/i);
  });

  it("cancels timed-out workers and can still extract a subsequent file", async () => {
    const content = Buffer.from("Date,Description,Amount\n2026-11-13,Shop,12");
    await expect(
      extractStatement("csv", content, undefined, 1),
    ).rejects.toThrow(/timed out/i);
    await expect(
      extractStatement("csv", content, AbortSignal.abort()),
    ).rejects.toThrow(/canceled/i);
    await expect(extractStatement("csv", content)).resolves.toMatchObject([
      { name: "CSV statement" },
    ]);
  });
});
