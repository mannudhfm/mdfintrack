import {
  STATEMENT_MAX_BYTES,
  type SpreadsheetFormat,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import { parseCsv } from "./csv.js";
import { parseXlsx } from "./xlsx.js";
import { StatementError, validateTables, type TableParser } from "./table.js";

const parsers = {
  csv: parseCsv,
  xlsx: parseXlsx,
} satisfies Record<SpreadsheetFormat, TableParser>;

export async function parseStatement(format: SpreadsheetFormat, raw: Buffer) {
  if (!raw.length) throw new StatementError("The statement file is empty.");
  if (raw.length > STATEMENT_MAX_BYTES)
    throw new StatementError("The statement exceeds the 4 MiB upload limit.");
  const parser = parsers[format];
  if (!parser) throw new StatementError("Choose a CSV or XLSX statement.");
  return validateTables(await parser(raw));
}
