import {
  addMonths,
  differenceInCalendarDays,
  endOfMonth,
  format,
  parseISO,
  subDays,
} from "date-fns";
import type {
  Account,
  DateRange,
  Expense,
  ExpenseScope,
  FinancialSummary,
  Transaction,
} from "./model.js";

export const indexById = <T extends { id: string }>(items: readonly T[]) =>
  new Map(items.map((item) => [item.id, item]));
export const originalExpense = (
  row: Transaction,
  index: ReadonlyMap<string, Transaction>,
): Expense | undefined => {
  if (row.type === "expense") return row;
  const original =
    row.type === "refund" ? index.get(row.originalTransactionId) : undefined;
  return original?.type === "expense" ? original : undefined;
};
export const transactionCategory = (
  row: Transaction,
  index: ReadonlyMap<string, Transaction>,
) => (row.type === "income" ? row : originalExpense(row, index));
export const expenseAmount = (row: Transaction) =>
  row.type === "expense"
    ? row.amountInPaise
    : row.type === "refund"
      ? -row.amountInPaise
      : 0;
export const matchesScope = (
  row: Transaction,
  index: ReadonlyMap<string, Transaction>,
  scope: ExpenseScope,
) =>
  scope === "all" ||
  (expenseAmount(row) !== 0 &&
    Boolean(originalExpense(row, index)?.eventId) === (scope === "event"));

export function summarizeLedger(
  rows: readonly Transaction[],
  index: ReadonlyMap<string, Transaction>,
  scope: ExpenseScope = "all",
): FinancialSummary {
  let income = 0,
    regular = 0,
    event = 0;
  for (const row of rows) {
    if (row.type === "income") income += row.amountInPaise;
    if (!matchesScope(row, index, scope)) continue;
    if (originalExpense(row, index)?.eventId) event += expenseAmount(row);
    else regular += expenseAmount(row);
  }
  const expenses = regular + event;
  return { income, regular, event, expenses, surplus: income - expenses };
}

export function totalsByCategory(
  rows: readonly Transaction[],
  index: ReadonlyMap<string, Transaction>,
  scope: ExpenseScope = "all",
  includeIncome = false,
) {
  const totals = new Map<string, { amount: number; count: number }>();
  for (const row of rows) {
    const category = transactionCategory(row, index);
    if (
      !category ||
      (!includeIncome && row.type === "income") ||
      (row.type !== "income" && !matchesScope(row, index, scope))
    )
      continue;
    const total = totals.get(category.categoryId) ?? { amount: 0, count: 0 };
    total.amount +=
      row.type === "income" ? row.amountInPaise : expenseAmount(row);
    total.count++;
    totals.set(category.categoryId, total);
  }
  return totals;
}

export const affectsAccount = (row: Transaction, id: string) =>
  row.accountId === id ||
  (row.type === "transfer" && row.destinationAccountId === id);
export function summarizeAccount(
  account: Account,
  rows: readonly Transaction[],
  through?: string,
) {
  let inflows = 0,
    outflows = 0,
    count = 0;
  for (const row of rows) {
    if (
      row.date < account.openingDate ||
      (through && row.date > through) ||
      !affectsAccount(row, account.id)
    )
      continue;
    count++;
    if (
      (row.type === "transfer" && row.destinationAccountId === account.id) ||
      row.type === "income" ||
      row.type === "refund"
    )
      inflows += row.amountInPaise;
    else outflows += row.amountInPaise;
  }
  const opening =
    through && through < account.openingDate ? 0 : account.openingBalance;
  const liability = account.type === "credit" || account.type === "loan";
  const position = (liability ? -opening : opening) + inflows - outflows;
  return {
    position,
    inflows,
    outflows,
    count,
    outstanding: liability ? Math.max(0, -position) : 0,
  };
}

export const offsetPeriod = (month: string, offset: number) =>
  format(addMonths(parseISO(month + "-01"), offset), "yyyy-MM");
export const dateOnly = (date: Date) => format(date, "yyyy-MM-dd");
export const monthRange = (month: string): DateRange => ({
  from: month + "-01",
  to: dateOnly(endOfMonth(parseISO(month + "-01"))),
});
export const withinRange = (rows: readonly Transaction[], range: DateRange) =>
  rows.filter((row) => row.date >= range.from && row.date <= range.to);
export const rangeDays = (range: DateRange) =>
  differenceInCalendarDays(parseISO(range.to), parseISO(range.from)) + 1;
export const previousRange = (range: DateRange): DateRange => ({
  from: dateOnly(subDays(parseISO(range.from), rangeDays(range))),
  to: dateOnly(subDays(parseISO(range.from), 1)),
});
export const percentageChange = (current: number, previous: number) =>
  previous === 0 ? null : ((current - previous) / Math.abs(previous)) * 100;
export function remainingRefund(
  expense: Expense,
  rows: readonly Transaction[],
  excludingId?: string,
) {
  return (
    expense.amountInPaise -
    rows.reduce(
      (sum, row) =>
        sum +
        (row.type === "refund" &&
        row.originalTransactionId === expense.id &&
        row.id !== excludingId
          ? row.amountInPaise
          : 0),
      0,
    )
  );
}
