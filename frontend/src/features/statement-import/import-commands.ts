import {
  indexById,
  originalExpense,
  summarizeAccount,
  summarizeLedger,
} from "../financial/calculations.js";
import { datasetIssue } from "../financial/integrity.js";
import { statementMerchant } from "./merchant-normalization.js";
import { normalize } from "./statement-text.js";
import {
  importBatchSchema,
  transactionSchema,
  type Dataset,
  type ImportBatch,
  type MerchantRule,
  type Transaction,
} from "../financial/model.js";
import {
  duplicateChecker,
  rowIssue,
  sourceIdentity,
  specIssue,
  toLedgerTransaction,
  type ImportRequest,
} from "./import-review.js";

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
  const references = new Set<string>();
  const rules = new Map(data.merchantRules.map((rule) => [rule.id, rule]));
  const remembered = new Map<string, MerchantRule>();
  const indexedRules = new Map<string, MerchantRule[]>();
  for (const rule of rules.values()) {
    if (!rule.accountId || rule.mode !== "exact") continue;
    const key =
      rule.accountId + "\0" + rule.direction + "\0" + normalize(rule.match);
    const existing = indexedRules.get(key) ?? [];
    existing.push(rule);
    indexedRules.set(key, existing);
  }
  const duplicates = duplicateChecker(context, data, rows);
  const skippedDuplicates = rows.filter(
    (row) => !row.selected && duplicates.check(row).status !== "Unique",
  ).length;
  for (const row of selected) {
    const identity = sourceIdentity(row, context);
    if (identity.referenceKey && references.has(identity.referenceKey))
      return "Select only one transaction per bank reference.";
    if (identity.referenceKey) references.add(identity.referenceKey);
    const duplicate = duplicates.check(row);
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
    if (row.rememberMerchant) {
      const identity = statementMerchant(row);
      if (
        (row.type !== "expense" && row.type !== "income") ||
        identity.personalAddress ||
        !identity.key ||
        identity.key.length > 80
      )
        return "Remember preferences only for a clearly identified merchant and ordinary transaction.";
      const key = row.accountId + "\0" + row.direction + "\0" + identity.key;
      const previous = remembered.get(key);
      if (
        previous &&
        (previous.categoryId !== row.categoryId ||
          (previous.subcategoryId ?? "") !== row.subcategoryId)
      )
        return "Choose one preference per merchant, account, and direction.";
      const existing = indexedRules.get(key) ?? [];
      if (existing.length > 1)
        return "Resolve the overlapping exact merchant rules before remembering this preference.";
      const rule: MerchantRule = {
        id:
          previous?.id ??
          existing[0]?.id ??
          batchId + "-rule-" + imported.length,
        priority: existing[0]?.priority ?? 50,
        mode: "exact",
        active: true,
        match: identity.key,
        direction: row.direction,
        accountId: row.accountId,
        categoryId: row.categoryId,
        subcategoryId: row.subcategoryId || undefined,
      };
      remembered.set(key, rule);
      rules.set(rule.id, rule);
    }
    imported.push(parsed.data);
    duplicates.add(parsed.data);
    receipts.push({
      id: parsed.data.id,
      ...identity,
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
    skippedDuplicates,
  });
  if (!batch.success)
    return "Import date, statement identity, or batch counts are invalid.";
  const next = {
    ...data,
    transactions: [...data.transactions, ...imported],
    importBatches: [...data.importBatches, batch.data],
    merchantRules: [...rules.values()],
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
