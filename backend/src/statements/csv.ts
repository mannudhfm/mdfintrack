import { parse } from "csv-parse/sync";
import {
  StatementError,
  maxCellLength,
  utf8,
  type TableParser,
} from "./table.js";

export const parseCsv: TableParser = (raw) => {
  const text = utf8(raw);
  const candidates = [",", ";", "\t"].flatMap((delimiter) => {
    try {
      const records = parse(text, {
        bom: true,
        delimiter,
        relax_column_count: true,
        max_record_size: 40 * maxCellLength,
      });
      const quality = new Map<number, number>();
      for (const row of records.slice(0, 80)) {
        if (row.length >= 2)
          quality.set(row.length, (quality.get(row.length) ?? 0) + 1);
      }
      return [{ records, score: Math.max(0, ...quality.values()) }];
    } catch {
      return [];
    }
  });
  const best = candidates.sort((a, b) => b.score - a.score)[0];
  if (!best || best.score === 0)
    throw new StatementError(
      "A valid comma, semicolon, or tab-separated statement is required.",
    );
  return [
    {
      name: "CSV statement",
      rows: best.records
        .map((row, index) => ({
          number: index + 1,
          cells: row.map((text) => ({ text })),
        }))
        .filter((row) => row.cells.some((cell) => cell.text.trim())),
    },
  ];
};
