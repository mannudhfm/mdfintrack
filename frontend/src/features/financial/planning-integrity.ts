import { addMonths, parseISO } from "date-fns";
import { affectsAccount, dateOnly, indexById } from "./calculations.js";
import type {
  Account,
  Category,
  Dataset,
  LoanPayment,
  Transaction,
} from "./model.js";

export const isAsset = (account: Account | undefined): account is Account =>
  Boolean(account && account.type !== "credit" && account.type !== "loan");
export const occurrenceKey = (itemId: string, date: string) =>
  itemId + ":" + date;
export const paymentRows = (payment: LoanPayment) =>
  [payment.principalId, payment.interestId, payment.feeId].filter(
    (id): id is string => Boolean(id),
  );

export function planningIssue(data: Dataset): string | null {
  const plan = data.planning;
  const accounts = indexById(data.accounts),
    categories = indexById(data.categories),
    txs = indexById(data.transactions);
  const budgets = new Set(plan.budgets.map(({ month }) => month));
  const goals = indexById(plan.goals),
    recurring = indexById(plan.recurring),
    loans = indexById(plan.loans);
  if (
    budgets.size !== plan.budgets.length ||
    [
      plan.categoryBudgets,
      plan.recurring,
      plan.occurrences,
      plan.goals,
      plan.savings,
      plan.loans,
      plan.loanPayments,
    ].some((items) => new Set(items.map(({ id }) => id)).size !== items.length)
  )
    return "Planning record identifiers must be unique.";
  const validCategory = (id: string, sub?: string) => {
    const category: Category | undefined = categories.get(id);
    return (
      category?.type === "expense" &&
      (!sub || category.subcategories.some(({ id }) => id === sub))
    );
  };
  const allocatedCategories = new Set<string>();
  for (const row of plan.categoryBudgets) {
    if (
      !budgets.has(row.month) ||
      !validCategory(row.categoryId, row.subcategoryId)
    )
      return "A budget allocation references an invalid budget or category.";
    const key = [row.month, row.categoryId, row.subcategoryId].join(":");
    if (allocatedCategories.has(key))
      return "This category or subcategory already has an allocation for the month.";
    allocatedCategories.add(key);
  }
  for (const item of plan.recurring) {
    const account = accounts.get(item.accountId);
    if (
      !validCategory(item.categoryId, item.subcategoryId) ||
      !account ||
      account.type === "loan" ||
      item.firstDue < item.start ||
      item.anchor < item.start ||
      (item.end && item.end < item.firstDue)
    )
      return "A recurring schedule has invalid dates, account, or category.";
  }
  const linkedOccurrences = new Set<string>();
  for (const occurrence of plan.occurrences) {
    const item = recurring.get(occurrence.itemId);
    if (
      !item ||
      occurrence.id !== occurrenceKey(item.id, occurrence.scheduled) ||
      (occurrence.skipped && occurrence.transactionId)
    )
      return "A recurring occurrence has an invalid identity or status.";
    if (!occurrence.transactionId) continue;
    const row = txs.get(occurrence.transactionId);
    if (row?.type !== "expense" || row.eventId || linkedOccurrences.has(row.id))
      return "A recurring payment must reference one distinct regular expense.";
    linkedOccurrences.add(row.id);
  }
  for (const goal of plan.goals) {
    if (
      goal.target < goal.start ||
      (goal.linkedAccountId && !isAsset(accounts.get(goal.linkedAccountId)))
    )
      return "A savings goal references an invalid date or funding account.";
  }
  const linkedTransfers = new Set<string>(),
    reservations = new Map<string, number>();
  for (const allocation of [...plan.savings].sort((a, b) =>
    a.date.localeCompare(b.date),
  )) {
    const goal = goals.get(allocation.goalId);
    const account = accounts.get(allocation.accountId);
    if (
      !goal ||
      !isAsset(account) ||
      allocation.date < goal.start ||
      allocation.date < account.openingDate
    )
      return "A savings allocation references an invalid goal, account, or date.";
    const key = JSON.stringify([goal.id, account.id]);
    const balance =
      (reservations.get(key) ?? 0) +
      allocation.amount * (allocation.kind === "reserve" ? 1 : -1);
    if (balance < 0)
      return "Savings releases cannot exceed the reserved funds.";
    reservations.set(key, balance);
    if (!allocation.transferId) continue;
    const transfer = txs.get(allocation.transferId);
    if (
      transfer?.type !== "transfer" ||
      linkedTransfers.has(transfer.id) ||
      transfer.amountInPaise < allocation.amount ||
      transfer.date > allocation.date ||
      !isAsset(accounts.get(transfer.accountId)) ||
      !isAsset(accounts.get(transfer.destinationAccountId)) ||
      (allocation.kind === "reserve"
        ? transfer.destinationAccountId !== allocation.accountId
        : transfer.accountId !== allocation.accountId)
    )
      return "A savings allocation must reference a distinct eligible transfer. Resolve the allocation before editing that transfer.";
    linkedTransfers.add(transfer.id);
  }
  const liabilityIds = new Set<string>();
  for (const loan of plan.loans) {
    const liability = accounts.get(loan.liabilityId);
    if (
      liability?.type !== "loan" ||
      liabilityIds.has(liability.id) ||
      !isAsset(accounts.get(loan.accountId)) ||
      liability.openingBalance < 0 ||
      liability.openingBalance > loan.principal ||
      liability.openingDate < loan.start ||
      loan.firstDue < loan.start
    )
      return "A loan references an invalid liability account, payment account, date, or opening principal.";
    liabilityIds.add(liability.id);
  }
  if (
    data.accounts.some(
      ({ type, id }) => type === "loan" && !liabilityIds.has(id),
    )
  )
    return "Every loan liability account must have a loan.";
  const allPaymentRows = new Set<string>(),
    allPrincipalRows = new Set<string>(),
    dueKeys = new Set<string>();
  for (const payment of plan.loanPayments) {
    const loan = loans.get(payment.loanId);
    const liability = loan && accounts.get(loan.liabilityId);
    if (
      !loan ||
      !liability ||
      payment.date < liability.openingDate ||
      !paymentRows(payment).length
    )
      return "A loan movement needs an existing loan, valid date, and ledger entries.";
    if (payment.kind === "EMI") {
      const key = loan.id + ":" + payment.due;
      const schedule = Array.from({ length: loan.months }, (_, index) =>
        dateOnly(addMonths(parseISO(loan.firstDue), index)),
      );
      if (
        !payment.due ||
        dueKeys.has(key) ||
        payment.due < liability.openingDate ||
        !schedule.includes(payment.due)
      )
        return "An EMI must have one distinct scheduled occurrence.";
      dueKeys.add(key);
    } else if (payment.due)
      return "Only an EMI can be linked to a scheduled installment.";
    const principal = payment.principalId
      ? txs.get(payment.principalId)
      : undefined;
    const interest = payment.interestId
      ? txs.get(payment.interestId)
      : undefined;
    const fee = payment.feeId ? txs.get(payment.feeId) : undefined;
    const matched = payment.matchedExpense;
    if (
      matched &&
      (matched.type !== "expense" ||
        matched.eventId ||
        !validCategory(matched.categoryId, matched.subcategoryId) ||
        matched.date !== payment.date ||
        matched.amountInPaise !==
          [principal, interest, fee].reduce(
            (sum, row) => sum + (row?.amountInPaise ?? 0),
            0,
          ) ||
        !paymentRows(payment).includes(matched.id) ||
        txs.get(matched.id)?.source !== matched.source ||
        txs.get(matched.id)?.accountId !== matched.accountId ||
        payment.kind === "Disbursement")
    )
      return "A matched loan movement must preserve its original expense reference and total.";
    let cashId: string | undefined;
    if (payment.principalId) {
      if (
        principal?.type !== "transfer" ||
        (payment.kind === "Disbursement"
          ? principal.accountId !== liability.id
          : principal.destinationAccountId !== liability.id)
      )
        return "A loan principal entry must move between its liability and a payment account.";
      cashId =
        payment.kind === "Disbursement"
          ? principal.destinationAccountId
          : principal.accountId;
      allPrincipalRows.add(principal.id);
    }
    if (
      (payment.kind === "Disbursement" && (!principal || payment.interestId)) ||
      (payment.kind === "Prepayment" && (!principal || payment.interestId)) ||
      (payment.kind === "Fee" &&
        (!payment.feeId || principal || payment.interestId))
    )
      return "The ledger breakdown does not match this loan movement type.";
    for (const [id, charge] of [
      [payment.interestId, interest],
      [payment.feeId, fee],
    ] as const) {
      if (!id) continue;
      if (
        charge?.type !== "expense" ||
        charge.eventId ||
        (cashId && cashId !== charge.accountId)
      )
        return "Loan charges must be regular expenses from the same payment account.";
      cashId ??= charge.accountId;
    }
    if (!isAsset(accounts.get(cashId ?? "")))
      return "Loan movements require an asset account.";
    for (const id of paymentRows(payment)) {
      if (
        allPaymentRows.has(id) ||
        linkedOccurrences.has(id) ||
        txs.get(id)?.date !== payment.date ||
        linkedTransfers.has(id)
      )
        return "A ledger entry cannot be shared by two financial commitments.";
      allPaymentRows.add(id);
    }
  }
  for (const loan of plan.loans) {
    const liability = accounts.get(loan.liabilityId)!;
    let balance = liability.openingBalance,
      drawn = balance;
    for (const row of data.transactions
      .filter((tx) => affectsAccount(tx, liability.id))
      .sort((a, b) => a.date.localeCompare(b.date))) {
      if (!allPrincipalRows.has(row.id) || row.type !== "transfer")
        return "Use Loans & Debts to change transactions involving a loan liability.";
      if (row.accountId === liability.id) {
        drawn += row.amountInPaise;
        balance += row.amountInPaise;
      } else balance -= row.amountInPaise;
      if (balance < 0 || drawn > loan.principal)
        return "A loan movement exceeds remaining principal or the original borrowing limit.";
    }
    if (loan.status !== "Active" && balance > 0)
      return "A loan with outstanding principal cannot be closed or archived.";
  }
  const defaultAccount = plan.preferences.defaultAccount;
  if (
    defaultAccount &&
    (!accounts.has(defaultAccount) ||
      accounts.get(defaultAccount)?.type === "loan")
  )
    return "The default account does not exist.";
  return null;
}

export const loanLinkFor = (data: Dataset, row: Transaction) =>
  data.planning.loanPayments.find((payment) =>
    paymentRows(payment).includes(row.id),
  );
