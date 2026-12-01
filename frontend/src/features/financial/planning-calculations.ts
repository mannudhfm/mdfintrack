import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  differenceInCalendarMonths,
  parseISO,
} from "date-fns";
import {
  dateOnly,
  expenseAmount,
  indexById,
  monthRange,
  originalExpense,
  summarizeAccount,
  withinRange,
} from "./calculations.js";
import { isAsset, occurrenceKey } from "./planning-integrity.js";
import type {
  Dataset,
  DateRange,
  Loan,
  RecurringItem,
  RecurringOccurrence,
} from "./model.js";

export type BudgetStatus =
  | "No budget defined"
  | "Within budget"
  | "Approaching limit"
  | "Limit reached"
  | "Over budget";
export function budgetStatus(
  actual: number,
  limit: number | undefined,
  warning = 80,
): BudgetStatus {
  if (limit === undefined) return "No budget defined";
  if (actual > limit) return "Over budget";
  if (actual === limit) return "Limit reached";
  if (limit && actual * 100 >= limit * warning) return "Approaching limit";
  return "Within budget";
}
export function budgetOverview(data: Dataset, month: string) {
  const budget = data.planning.budgets.find((item) => item.month === month);
  const index = indexById(data.transactions);
  const categories = indexById(data.categories);
  const regular = withinRange(data.transactions, monthRange(month)).filter(
    (row) => expenseAmount(row) !== 0 && !originalExpense(row, index)?.eventId,
  );
  const actual = regular.reduce((sum, row) => sum + expenseAmount(row), 0);
  const allocations = data.planning.categoryBudgets.filter(
    (item) => item.month === month,
  );
  const parent = new Set(
    allocations
      .filter(({ subcategoryId }) => !subcategoryId)
      .map(({ categoryId }) => categoryId),
  );
  const allocated = allocations.reduce(
    (sum, row) =>
      sum + (row.subcategoryId && parent.has(row.categoryId) ? 0 : row.amount),
    0,
  );
  const warning = budget?.warning ?? data.planning.preferences.budgetWarning;
  const rows = allocations.map((allocation) => {
    const category = categories.get(allocation.categoryId);
    const subcategory = category?.subcategories.find(
      ({ id }) => id === allocation.subcategoryId,
    );
    const transactions = regular.filter((row) => {
      const expense = originalExpense(row, index);
      return (
        expense?.categoryId === allocation.categoryId &&
        (!allocation.subcategoryId ||
          expense.subcategoryId === allocation.subcategoryId)
      );
    });
    const actual = transactions.reduce(
      (sum, row) => sum + expenseAmount(row),
      0,
    );
    const childTotal = allocation.subcategoryId
      ? 0
      : allocations
          .filter(
            (child) =>
              child.categoryId === allocation.categoryId && child.subcategoryId,
          )
          .reduce((sum, row) => sum + row.amount, 0);
    return {
      allocation,
      category,
      label:
        (category?.name ?? "Unknown category") +
        (subcategory ? " / " + subcategory.name : ""),
      actual,
      transactions,
      childTotal,
      status: budgetStatus(actual, allocation.amount, warning),
    };
  });
  return {
    budget,
    actual,
    remaining: budget ? budget.amount - actual : undefined,
    allocated,
    rows,
    transactions: regular,
    status: budgetStatus(actual, budget?.amount, warning),
  };
}

const monthCadence = {
  Monthly: 1,
  Quarterly: 3,
  "Half-yearly": 6,
  Yearly: 12,
} as const;
export function scheduleDates(
  item: RecurringItem,
  { from, to }: DateRange,
): string[] {
  const date = parseISO(item.anchor),
    start = parseISO(from);
  const months =
    item.frequency in monthCadence
      ? monthCadence[item.frequency as keyof typeof monthCadence]
      : 0;
  const interval =
    item.frequency === "Weekly"
      ? 7
      : item.frequency === "Every two weeks"
        ? 14
        : item.interval;
  const diff = months
    ? differenceInCalendarMonths(start, date) / months
    : differenceInCalendarDays(start, date) / interval;
  const result: string[] = [];
  const end = parseISO(to);
  if (Number.isNaN(end.getTime()) || Number.isNaN(date.getTime()))
    return result;
  for (let i = Math.max(0, Math.floor(diff) - 1); ; i++) {
    const next = months
      ? addMonths(date, i * months)
      : addDays(date, i * interval);
    if (next > end) break;
    const current = dateOnly(next);
    if (item.end && current > item.end) break;
    if (current >= from && current >= item.firstDue && current >= item.start)
      result.push(current);
  }
  return result;
}
export function listOccurrences(
  data: Dataset,
  range: DateRange,
  today: string,
) {
  const plan = data.planning;
  const byId = indexById(plan.occurrences);
  for (const item of plan.recurring)
    if (item.status === "Active") {
      for (const date of scheduleDates(item, range)) {
        const id = occurrenceKey(item.id, date);
        if (!byId.has(id))
          byId.set(id, {
            id,
            itemId: item.id,
            scheduled: date,
            due: date,
            skipped: false,
          });
      }
    }
  const items = indexById(plan.recurring);
  return [...byId.values()]
    .filter(({ due }) => due >= range.from && due <= range.to)
    .map((occurrence) => ({
      occurrence,
      item: items.get(occurrence.itemId)!,
      status: occurrenceStatus(occurrence, today),
    }))
    .sort((a, b) => a.occurrence.due.localeCompare(b.occurrence.due));
}
export function occurrenceStatus(row: RecurringOccurrence, today: string) {
  return row.transactionId
    ? "Paid"
    : row.skipped
      ? "Skipped"
      : row.due < today
        ? "Overdue"
        : row.due === today
          ? "Due"
          : "Upcoming";
}
export function annualCommitment(item: RecurringItem) {
  const turns =
    item.frequency === "Weekly"
      ? 52
      : item.frequency === "Every two weeks"
        ? 26
        : item.frequency === "Custom days"
          ? 365 / item.interval
          : 12 / monthCadence[item.frequency];
  return Math.round(item.amount * turns);
}

export function reservedSavings(
  data: Dataset,
  filters: { goalId?: string; accountId?: string; through?: string } = {},
) {
  return data.planning.savings
    .filter(
      (row) =>
        (!filters.goalId || row.goalId === filters.goalId) &&
        (!filters.accountId || row.accountId === filters.accountId) &&
        (!filters.through || row.date <= filters.through),
    )
    .reduce(
      (sum, row) => sum + row.amount * (row.kind === "reserve" ? 1 : -1),
      0,
    );
}
export function availableSavings(
  data: Dataset,
  accountId: string,
  through?: string,
) {
  const account = data.accounts.find(({ id }) => id === accountId);
  return isAsset(account)
    ? summarizeAccount(account, data.transactions, through).position -
        reservedSavings(data, { accountId, through })
    : 0;
}
export const monthsTo = (target: string, from: string) =>
  Math.max(
    1,
    differenceInCalendarMonths(parseISO(target), parseISO(from)) +
      Number(target.slice(-2) > from.slice(-2)),
  );
export function loanOutstanding(data: Dataset, loan: Loan, through?: string) {
  const account = data.accounts.find(({ id }) => id === loan.liabilityId);
  return account
    ? summarizeAccount(account, data.transactions, through).outstanding
    : 0;
}
export function trackedWorth(data: Dataset, through?: string) {
  return data.accounts.reduce(
    (out, account) => {
      const position = summarizeAccount(
        account,
        data.transactions,
        through,
      ).position;
      if (position < 0) out.liabilities -= position;
      else out.assets += position;
      out.net = out.assets - out.liabilities;
      return out;
    },
    { assets: 0, liabilities: 0, net: 0 },
  );
}

export function loanEmi(principal: number, annualBps: number, months: number) {
  if (principal <= 0 || months <= 0) return 0;
  if (!annualBps) return Math.max(1, Math.round(principal / months));
  const rate = annualBps / 120000;
  return Math.round(
    (principal * rate) / -Math.expm1(-months * Math.log1p(rate)),
  );
}
export const monthlyInterest = (principal: number, annualBps: number) =>
  Number((BigInt(principal) * BigInt(annualBps) + 60000n) / 120000n);
export type Installment = {
  date: string;
  opening: number;
  interest: number;
  principal: number;
  paid: number;
  prepayment: number;
  closing: number;
};
export function amortization(
  principal: number,
  annualBps: number,
  payment: number,
  months: number,
  firstDue: string,
  options: {
    finish?: boolean;
    extra?: number;
    prepayment?: number;
    prepaymentDate?: string;
  } = {},
) {
  const rows: Installment[] = [];
  let balance = principal,
    applied = false;
  const anchor = parseISO(firstDue);
  for (let index = 0; index < months && balance > 0; index++) {
    const date = dateOnly(addMonths(anchor, index));
    const opening = balance;
    const prepayment =
      !applied && options.prepaymentDate && date >= options.prepaymentDate
        ? Math.min(balance, options.prepayment ?? 0)
        : 0;
    if (prepayment) {
      applied = true;
      balance -= prepayment;
    }
    const interest = monthlyInterest(balance, annualBps);
    const requested =
      options.finish && index === months - 1
        ? balance + interest
        : payment + (options.extra ?? 0);
    const principal = Math.max(0, Math.min(balance, requested - interest));
    const paid = Math.min(balance + interest, requested);
    balance -= principal;
    if (paid < interest) balance += interest - paid;
    rows.push({
      date,
      opening,
      interest,
      principal,
      paid,
      prepayment,
      closing: balance,
    });
  }
  return rows;
}
export function scheduledLoanDates(loan: Loan) {
  return Array.from({ length: loan.months }, (_, index) =>
    dateOnly(addMonths(parseISO(loan.firstDue), index)),
  );
}
export function loanObligations(
  data: Dataset,
  range: DateRange,
  today: string,
) {
  return data.planning.loans
    .filter(
      (loan) => loan.status === "Active" && loanOutstanding(data, loan) > 0,
    )
    .flatMap((loan) => {
      const opening =
        data.accounts.find(({ id }) => id === loan.liabilityId)?.openingDate ??
        loan.start;
      const paid = new Set(
        data.planning.loanPayments
          .filter((row) => row.loanId === loan.id && row.kind === "EMI")
          .map(({ due }) => due),
      );
      return scheduledLoanDates(loan)
        .filter(
          (date) =>
            date >= opening &&
            date >= range.from &&
            date <= range.to &&
            !paid.has(date),
        )
        .map((date) => ({
          loan,
          date,
          status:
            date < today ? "Overdue" : date === today ? "Due" : "Upcoming",
        }));
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}
