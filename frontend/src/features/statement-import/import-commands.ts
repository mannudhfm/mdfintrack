import {
  indexById,
  originalExpense,
  summarizeAccount,
  summarizeLedger,
} from "@/features/financial/calculations";
import { datasetIssue } from "@/features/financial/integrity";
import {
  importBatchSchema,
  transactionSchema,
  type Dataset,
  type ImportBatch,
  type Transaction,
} from "@/features/financial/model";
import {
  duplicateStatus,
  rowIssue,
  sourceIdentity,
  specIssue,
  toLedgerTransaction,
  type ImportRequest,
} from "./import-review";

export type ImportChange = { data: Dataset; message: string };
const revisionOf = (row: Transaction) => String(row.editRevision ?? 0);

export function prepareImport(
  data: Dataset,
  request: ImportRequest,
): ImportChange | string {
  const { context, rows, importedAt, batchId } = request;
  if (data.importBatches.some(({ id }) => id === batchId))
    return "This import batch has already been confirmed.";
  const issue = specIssue(context, data);
  if (issue) return issue;
  const selected = rows.filter(({ selected }) => selected);
  if (!selected.length) return "Select at least one eligible transaction.";
  if (new Set(rows.map(({ rowId }) => rowId)).size !== rows.length)
    return "The extraction contains repeated source row IDs. Start a new extraction.";
  const imported: Transaction[] = [];
  const receipts: ImportBatch["receipts"] = [];
  for (const row of selected) {
    const duplicate = duplicateStatus(
      row,
      context,
      { ...data, transactions: [...data.transactions, ...imported] },
      rows,
    );
    if (duplicate.status === "Confirmed")
      return row.merchant + ": " + duplicate.explanation;
    if (duplicate.status === "Possible" && !row.keepSeparate)
      return (
        row.merchant + ": review the possible duplicate before confirming."
      );
    const error = rowIssue(row, data);
    if (error) return row.merchant + ": " + error;
    const parsed = transactionSchema.safeParse(
      toLedgerTransaction(
        row,
        context,
        batchId + "-" + row.rowId,
        batchId,
        importedAt,
      ),
    );
    if (!parsed.success)
      return (
        row.merchant + ": extracted details or source metadata are invalid."
      );
    imported.push(parsed.data);
    receipts.push({
      id: parsed.data.id,
      ...sourceIdentity(row, context),
      snapshot: revisionOf(parsed.data),
    });
  }
  const batch = importBatchSchema.safeParse({
    id: batchId,
    name: context.name,
    statementKey: context.key,
    institution: context.institution,
    accountId: context.accountId,
    period: context.period,
    statementType: context.type,
    importedAt,
    extracted: rows.length,
    receipts,
    skippedDuplicates: rows.filter(
      (row) =>
        !row.selected &&
        duplicateStatus(row, context, data, rows).status !== "Unique",
    ).length,
  });
  if (!batch.success)
    return "Import date, statement identity, or batch counts are invalid.";
  const next = {
    ...data,
    transactions: [...data.transactions, ...imported],
    importBatches: [...data.importBatches, batch.data],
  };
  return (
    datasetIssue(next) ?? {
      data: next,
      message:
        imported.length +
        (imported.length === 1
          ? " transaction imported."
          : " transactions imported."),
    }
  );
}

export function undoInspection(data: Dataset, batchId: string) {
  const batch = data.importBatches.find(({ id }) => id === batchId);
  if (!batch || batch.undoneAt)
    return { issue: "This import is already undone or no longer exists." };
  const index = indexById(data.transactions);
  const ids = new Set(batch.receipts.map(({ id }) => id));
  const rows: Transaction[] = [];
  for (const receipt of batch.receipts) {
    const row = index.get(receipt.id);
    if (!row || row.statement?.batchId !== batch.id)
      return {
        issue:
          "An imported transaction is missing or its batch association changed.",
      };
    if (revisionOf(row) !== receipt.snapshot)
      return {
        issue:
          row.merchant +
          " was edited after import. Review and resolve it individually.",
      };
    const expense = originalExpense(row, index);
    if (expense?.vendorId || (row.type === "income" && row.contributionId))
      return {
        issue:
          row.merchant +
          " is linked to a vendor or contribution. Resolve that record first.",
      };
    rows.push(row);
  }
  const dependent = data.transactions.find(
    (row) =>
      row.type === "refund" &&
      ids.has(row.originalTransactionId) &&
      !ids.has(row.id),
  );
  if (dependent)
    return {
      issue:
        dependent.merchant +
        " is a linked refund outside this batch. Resolve it before undoing.",
    };
  const remaining = data.transactions.filter(({ id }) => !ids.has(id));
  const issue = datasetIssue({ ...data, transactions: remaining });
  if (issue) return { issue };
  return {
    issue: undefined,
    batch,
    rows,
    remaining,
    summary: summarizeLedger(rows, index),
    accounts: data.accounts.flatMap((account) => {
      const delta =
        summarizeAccount(account, remaining).position -
        summarizeAccount(account, data.transactions).position;
      return delta ? [{ name: account.name, delta }] : [];
    }),
  };
}

export function prepareUndo(
  data: Dataset,
  batchId: string,
  timestamp: string,
): ImportChange | string {
  const check = undoInspection(data, batchId);
  if (check.issue || !check.batch || !check.remaining)
    return check.issue ?? "The import cannot be undone.";
  const batch = importBatchSchema.safeParse({
    ...check.batch,
    undoneAt: timestamp,
  });
  if (!batch.success || timestamp < check.batch.importedAt)
    return "The undo timestamp is invalid.";
  const next = {
    ...data,
    transactions: check.remaining,
    importBatches: data.importBatches.map((item) =>
      item.id === batchId ? batch.data : item,
    ),
  };
  return (
    datasetIssue(next) ?? {
      data: next,
      message: "Import undone. Ledger totals and balances were recalculated.",
    }
  );
}
