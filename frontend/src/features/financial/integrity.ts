import { indexById } from "./calculations.js";
import {
  accountSchema,
  categorySchema,
  datasetSchema,
  CONTRIBUTION_CATEGORY,
  legacyDatasetSchema,
  versionTwoDatasetSchema,
  MAX_MONEY,
  UNCATEGORIZED,
  transactionSchema,
  type Dataset,
} from "./model.js";
import {
  phaseThreeCollections,
  withContributionCategory,
} from "./event-seed.js";
import { planningIssue } from "./planning-integrity.js";
import { planningSeed } from "./planning-seed.js";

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
  const contributionCategory = categories.get(CONTRIBUTION_CATEGORY);
  if (
    !contributionCategory ||
    contributionCategory.archived ||
    contributionCategory.type !== "income"
  )
    return "The Event Contribution category must remain active.";
  const events = indexById(data.events),
    vendors = indexById(data.vendors),
    contributions = indexById(data.contributions),
    allocations = indexById(data.allocations),
    batches = indexById(data.importBatches);
  for (const items of [
    data.events,
    data.vendors,
    data.contributions,
    data.allocations,
    data.importBatches,
    data.merchantRules,
  ]) {
    if (new Set(items.map(({ id }) => id)).size !== items.length)
      return "Record IDs must be unique.";
  }
  const allocationKeys = new Set<string>();
  for (const allocation of data.allocations) {
    const category = categories.get(allocation.categoryId ?? "");
    if (
      !events.has(allocation.eventId) ||
      (allocation.categoryId && category?.type !== "expense") ||
      (allocation.subcategoryId &&
        !category?.subcategories.some(
          ({ id }) => id === allocation.subcategoryId,
        ))
    )
      return "The allocation references an invalid event or category.";
    const key = JSON.stringify([
      allocation.eventId,
      allocation.categoryId,
      allocation.subcategoryId,
      allocation.categoryId ? null : canonicalName(allocation.label),
    ]);
    if (!allocation.archived && allocationKeys.has(key))
      return "An active allocation already matches that category or label.";
    if (!allocation.archived) allocationKeys.add(key);
  }
  for (const vendor of data.vendors) {
    if (
      !events.has(vendor.eventId) ||
      categories.get(vendor.categoryId)?.type !== "expense"
    )
      return "The vendor references an invalid event or expense category.";
  }
  if (data.contributions.some(({ eventId }) => !events.has(eventId)))
    return "The contribution references an unknown event.";
  for (const rule of data.merchantRules) {
    const category = categories.get(rule.categoryId);
    if (
      !category ||
      category.type !== (rule.direction === "debit" ? "expense" : "income") ||
      (rule.accountId && !accounts.has(rule.accountId)) ||
      (rule.subcategoryId &&
        !category.subcategories.some(({ id }) => id === rule.subcategoryId))
    )
      return "A rule references an incompatible category, subcategory, or account.";
  }
  for (const batch of data.importBatches) {
    if (
      !accounts.has(batch.accountId) ||
      new Set(batch.receipts.map(({ id }) => id)).size !==
        batch.receipts.length ||
      batch.receipts.length + batch.skippedDuplicates > batch.extracted
    )
      return "An import batch has invalid references or counts.";
  }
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
    if (row.source === "statement_import") {
      const batch = batches.get(row.statement?.batchId ?? "");
      if (
        !row.statement ||
        !batch ||
        batch.undoneAt ||
        batch.accountId !== row.statement.accountId ||
        !batch.receipts.some(({ id }) => id === row.id)
      )
        return "A statement transaction references an invalid import batch.";
    } else if (row.statement) {
      return "Only imported transactions can hold statement metadata.";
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
      if (row.type === "expense" && row.eventId && !events.has(row.eventId))
        return "Choose an existing event.";
      if (row.type === "expense") {
        if (
          row.vendorId &&
          (!row.eventId || vendors.get(row.vendorId)?.eventId !== row.eventId)
        )
          return "The vendor payment must remain linked to its event.";
        if (
          row.allocationId &&
          (!row.eventId ||
            allocations.get(row.allocationId)?.eventId !== row.eventId)
        )
          return "The budget allocation must belong to this event.";
      } else if (
        row.eventId ||
        row.contributionId ||
        row.categoryId === CONTRIBUTION_CATEGORY
      ) {
        if (
          !row.eventId ||
          !row.contributionId ||
          contributions.get(row.contributionId)?.eventId !== row.eventId ||
          row.categoryId !== CONTRIBUTION_CATEGORY
        )
          return "The receipt must remain linked to its contribution and Event Contribution category.";
      }
    }
  }
  return planningIssue(data);
}

export function restoreDataset(input: unknown): Dataset | null {
  const parsed = datasetSchema.safeParse(input);
  return parsed.success && !datasetIssue(parsed.data) ? parsed.data : null;
}

export function migrateV1(input: unknown): Dataset | null {
  const parsed = legacyDatasetSchema.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.transactions.some((row) => row.source === "statement_import")
  )
    return null;
  const categories = withContributionCategory(parsed.data.categories);
  return restoreDataset({
    ...parsed.data,
    categories,
    ...phaseThreeCollections(categories),
    planning: planningSeed(categories),
  });
}
export function migrateV2(input: unknown): Dataset | null {
  const parsed = versionTwoDatasetSchema.safeParse(input);
  return parsed.success
    ? restoreDataset({
        ...parsed.data,
        planning: planningSeed(parsed.data.categories),
      })
    : null;
}

export { accountSchema, categorySchema, transactionSchema };
