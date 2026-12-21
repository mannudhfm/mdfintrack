import {
  STATEMENT_MAX_ROWS,
  type PdfSource,
} from "../../../frontend/src/features/statement-import/upload-contract.js";

export const maxColumns = 40;
export const maxCellLength = 4096;
export const maxCells = 80_000;
export const maxSheets = 8;
export const maxExpandedBytes = 16 * 1024 * 1024;

export class StatementError extends Error {}
export type Cell = {
  text: string;
  kind?: "number" | "formula" | "error" | "uncertain";
};
export type TableRow = {
  number: number;
  cells: Cell[];
  source?: PdfSource;
  issue?: string;
};
export type Table = {
  name: string;
  rows: TableRow[];
  epoch1904?: boolean;
};
export type TableParser = (raw: Buffer) => Table[] | Promise<Table[]>;

export function utf8(raw: Uint8Array) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    for (const character of text) {
      const code = character.charCodeAt(0);
      if (code < 32 && code !== 9 && code !== 10 && code !== 13)
        throw new Error("Control character");
    }
    return text;
  } catch {
    throw new StatementError(
      "Choose a valid UTF-8 statement. Binary or unexpected encoding was detected.",
    );
  }
}

export function validateTables(tables: Table[]) {
  let cellCount = 0;
  let rowCount = 0;
  if (!tables.length || tables.length > maxSheets)
    throw new StatementError("Choose a workbook with between 1 and 8 sheets.");
  for (const table of tables) {
    for (const row of table.rows) {
      rowCount++;
      cellCount += row.cells.length;
      if (row.cells.length > maxColumns)
        throw new StatementError(
          "The statement contains more than 40 columns.",
        );
      if (row.cells.some((cell) => cell.text.length > maxCellLength))
        throw new StatementError("A statement cell exceeds 4,096 characters.");
    }
  }
  if (rowCount > STATEMENT_MAX_ROWS || cellCount > maxCells)
    throw new StatementError(
      "The statement exceeds the 2,000-row or 80,000-cell limit.",
    );
  if (!rowCount) throw new StatementError("No statement rows were found.");
  return tables;
}
