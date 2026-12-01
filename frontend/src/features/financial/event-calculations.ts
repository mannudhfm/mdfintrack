import { expenseAmount, indexById, originalExpense } from "./calculations.js";
import type {
  Dataset,
  EventAllocation,
  EventContribution,
  EventVendor,
  Transaction,
} from "./model.js";

export const contributionIncome = (rows: readonly Transaction[]) =>
  rows.reduce(
    (sum, row) =>
      sum +
      (row.type === "income" && row.contributionId ? row.amountInPaise : 0),
    0,
  );

export function eventFinancials(
  data: Dataset,
  eventId: string,
  period?: { from: string; to: string },
) {
  const index = indexById(data.transactions);
  const all = data.transactions.filter(
    (row) =>
      originalExpense(row, index)?.eventId === eventId ||
      (row.type === "income" && row.eventId === eventId),
  );
  const rows = all.filter(
    ({ date }) => !period || (date >= period.from && date <= period.to),
  );
  const netSpent = rows.reduce((sum, row) => sum + expenseAmount(row), 0);
  const gross = rows.reduce(
    (sum, row) => sum + (row.type === "expense" ? row.amountInPaise : 0),
    0,
  );
  const received = contributionIncome(rows);
  const pending = data.vendors
    .filter((vendor) => vendor.eventId === eventId)
    .reduce(
      (sum, vendor) => sum + vendorFinancials(vendor, all, index).pending,
      0,
    );
  return {
    rows,
    netSpent,
    gross,
    received,
    pending,
    netCost: netSpent - received,
    projectedFunding: netSpent + pending - received,
  };
}

export function vendorFinancials(
  vendor: EventVendor,
  rows: readonly Transaction[],
  index: ReadonlyMap<string, Transaction>,
) {
  const linked = rows.filter(
    (row) => originalExpense(row, index)?.vendorId === vendor.id,
  );
  const refunds = linked.reduce(
    (sum, row) => sum + (row.type === "refund" ? row.amountInPaise : 0),
    0,
  );
  const paid = linked.reduce((sum, row) => sum + expenseAmount(row), 0);
  const pending = vendor.cancelled ? 0 : Math.max(0, vendor.agreed - paid);
  const status = vendor.cancelled
    ? "Cancelled"
    : paid > vendor.agreed
      ? "Overpaid"
      : paid >= vendor.agreed
        ? "Paid"
        : paid > 0
          ? "Partially paid"
          : "Unpaid";
  return { linked, refunds, paid, pending, status };
}

export function contributionFinancials(
  contribution: EventContribution,
  rows: readonly Transaction[],
) {
  const linked = rows.filter(
    (row) => row.type === "income" && row.contributionId === contribution.id,
  );
  const received = linked.reduce((sum, row) => sum + row.amountInPaise, 0);
  return {
    linked,
    received,
    pending: contribution.cancelled
      ? 0
      : Math.max(0, contribution.promised - received),
    status: contribution.cancelled
      ? "Cancelled"
      : received >= contribution.promised
        ? "Fully received"
        : received
          ? "Partially received"
          : "Promised",
  };
}

export function allocationFinancials(
  allocations: readonly EventAllocation[],
  rows: readonly Transaction[],
  index: ReadonlyMap<string, Transaction>,
) {
  const active = allocations.filter(({ archived }) => !archived);
  const results = new Map(
    active.map(({ id }) => [id, { amount: 0, rows: [] as Transaction[] }]),
  );
  for (const row of rows) {
    const expense = originalExpense(row, index);
    if (!expense) continue;
    const assigned = expense.allocationId
      ? active.find(({ id }) => id === expense.allocationId)
      : (active.find(
          ({ categoryId, subcategoryId }) =>
            categoryId === expense.categoryId &&
            subcategoryId &&
            subcategoryId === expense.subcategoryId,
        ) ??
        active.find(
          ({ categoryId, subcategoryId }) =>
            categoryId === expense.categoryId && !subcategoryId,
        ));
    const result = assigned && results.get(assigned.id);
    if (result) {
      result.amount += expenseAmount(row);
      result.rows.push(row);
    }
  }
  return results;
}

export const acceptsNewEventEntries = (event: {
  archived: boolean;
  status: string;
}) => !event.archived && event.status !== "Cancelled";
