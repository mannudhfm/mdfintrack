import {
  STATEMENT_MAX_BYTES,
  type StatementFormat,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import { parseCsv } from "./csv.js";
import { parseXlsx } from "./xlsx.js";
import { StatementError, validateTables, type TableParser } from "./table.js";

const parsers = {
  csv: parseCsv,
  xlsx: parseXlsx,
} satisfies Record<StatementFormat, TableParser>;

export async function parseStatement(format: StatementFormat, raw: Buffer) {
  if (!raw.length) throw new StatementError("The statement file is empty.");
  if (raw.length > STATEMENT_MAX_BYTES)
    throw new StatementError("The statement exceeds the 4 MiB upload limit.");
  const parser = parsers[format];
  if (!parser)
    throw new StatementError(
      "Choose a CSV or XLSX statement. PDF extraction is planned for a later phase.",
    );
  return validateTables(await parser(raw));
}
