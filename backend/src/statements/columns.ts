import {
  mappingFields,
  type MappingField,
  type StatementMapping,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import { normalize } from "../../../frontend/src/features/statement-import/statement-text.js";
import type { Cell } from "./table.js";

const alias: Record<MappingField, string[]> = {
  date: [
    "date",
    "transaction date",
    "txn date",
    "posting date",
    "trade date",
    "tran date",
    "transaction dt",
    "txn dt",
    "tran dt",
  ],
  valueDate: ["value date", "effective date"],
  description: [
    "description",
    "narration",
    "particulars",
    "transaction description",
    "remarks",
    "details",
    "transaction details",
    "transaction particulars",
    "transaction remarks",
  ],
  debit: [
    "debit",
    "debit amount",
    "withdrawal",
    "withdrawals",
    "withdrawal amount",
    "dr amount",
    "dr",
    "paid out",
    "money out",
  ],
  credit: [
    "credit",
    "credit amount",
    "deposit",
    "deposits",
    "deposit amount",
    "cr amount",
    "cr",
    "paid in",
    "money in",
  ],
  amount: ["amount", "transaction amount", "signed amount", "txn amount"],
  indicator: [
    "dr cr",
    "cr dr",
    "direction",
    "debit credit",
    "credit debit",
    "dr or cr",
  ],
  reference: [
    "reference",
    "reference number",
    "transaction reference",
    "ref no",
    "cheque no",
    "cheque number",
    "utr",
    "utr number",
    "reference no",
    "chq no",
    "chq ref no",
    "cheque ref no",
    "chq no ref no",
  ],
  balance: [
    "balance",
    "running balance",
    "closing balance",
    "available balance",
  ],
  currency: ["currency", "ccy", "currency code"],
};

export function detectColumns(cells: Cell[]) {
  const columns: StatementMapping["columns"] = {};
  for (const field of mappingFields) {
    const matches = cells.flatMap((cell, index) => {
      const label = normalize(cell.text).replace(/ (?:inr|rs)$/u, "");
      return alias[field].includes(label) ? [index] : [];
    });
    if (matches.length === 1) columns[field] = matches[0];
  }
  if (
    columns.amount !== undefined &&
    (columns.debit !== undefined || columns.credit !== undefined)
  )
    delete columns.amount;
  if (columns.amount === undefined) delete columns.indicator;
  return columns;
}
