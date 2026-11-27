import { indexById } from "./calculations";
import {
  accountSchema,
  categorySchema,
  datasetSchema,
  eventNames,
  MAX_MONEY,
  UNCATEGORIZED,
  transactionSchema,
  type Dataset,
} from "./model";

export const canonicalName = (value: string) => value.trim().toLowerCase();

export function datasetIssue(data: Dataset): string | null {
  const accounts = indexById(data.accounts),
    categories = indexById(data.categories),
    rows = indexById(data.transactions);
  if (
    accounts.size !== data.accounts.length ||
    categories.size !== data.categories.length ||
    rows.size !== data.transactions.length
  )
    return "Record IDs must be unique.";
  const fallback = categories.get(UNCATEGORIZED);
  if (!fallback || fallback.archived || fallback.type !== "expense")
    return "The system Others category must remain active.";
  const categoryNames = new Set<string>();
  for (const category of data.categories) {
    const key = category.type + ":" + canonicalName(category.name);
    if (categoryNames.has(key))
      return "A category with that name already exists for this type.";
    categoryNames.add(key);
    if (
      indexById(category.subcategories).size !==
        category.subcategories.length ||
      new Set(category.subcategories.map((sub) => canonicalName(sub.name)))
        .size !== category.subcategories.length
    )
      return "Subcategory names must be unique within their category.";
  }

  let openingTotal = 0;
  for (const account of data.accounts) {
    openingTotal += Math.abs(account.openingBalance);
    if (openingTotal > MAX_MONEY)
      return "The combined account openings exceed the supported total.";
    if (
      account.type === "credit" &&
      (account.openingBalance < 0 || !account.creditLimit)
    )
      return "Credit cards require a positive limit and a non-negative opening outstanding balance.";
    if (
      account.type !== "credit" &&
      (account.creditLimit || account.billingDay || account.dueDay)
    )
      return "Billing details apply to credit cards only.";
  }

  let total = 0;
  const refunds = new Map<string, number>();
  const external = new Set<string>();
  for (const row of data.transactions) {
    total += row.amountInPaise;
    if (total > MAX_MONEY)
      return "The ledger has reached the maximum supported total.";
    const account = accounts.get(row.accountId);
    if (!account) return "The transaction references an unknown account.";
    if (row.date < account.openingDate)
      return "The transaction date precedes the account opening balance date.";
    if (row.updatedAt < row.createdAt)
      return "Updated timestamp precedes creation.";
    if (row.externalId && row.source === "statement") {
      const key = row.accountId + "|" + row.externalId;
      if (external.has(key))
        return "That external transaction already exists for this account.";
      external.add(key);
    }
    if (row.type === "transfer") {
      const destination = accounts.get(row.destinationAccountId);
      if (!destination || destination.id === account.id)
        return "Choose a different destination account.";
      if (row.date < destination.openingDate)
        return "The transfer date precedes the destination account opening date.";
    } else if (row.type === "refund") {
      const original = rows.get(row.originalTransactionId);
      if (original?.type !== "expense")
        return "Resolve linked refunds before removing or changing the original expense type.";
      if (row.date < original.date)
        return "A refund cannot precede its original expense.";
      const amount = (refunds.get(original.id) ?? 0) + row.amountInPaise;
      if (amount > original.amountInPaise)
        return "The amount is below the total of linked refunds or exceeds the remaining refundable amount.";
      refunds.set(original.id, amount);
    } else {
      const category = categories.get(row.categoryId);
      if (!category || category.type !== row.type)
        return "Choose a category compatible with the transaction type.";
      if (
        row.subcategoryId &&
        !category.subcategories.some((sub) => sub.id === row.subcategoryId)
      )
        return "Choose a subcategory belonging to the selected category.";
      if (
        row.type === "expense" &&
        row.eventId &&
        !Object.hasOwn(eventNames, row.eventId)
      )
        return "Choose an existing event.";
    }
  }
  return null;
}

export function restoreDataset(input: unknown): Dataset | null {
  const parsed = datasetSchema.safeParse(input);
  return parsed.success && !datasetIssue(parsed.data) ? parsed.data : null;
}

export { accountSchema, categorySchema, transactionSchema };
