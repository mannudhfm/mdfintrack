import { newFinancialId } from "./helpers.js";
import {
  accountSchema,
  transactionSchema,
  UNCATEGORIZED,
  type Dataset,
  type Loan,
  type LoanPayment,
  type Transaction,
} from "../financial/model.js";
import { datasetIssue } from "../financial/integrity.js";
import {
  loanLinkFor,
  isAsset,
  paymentRows,
} from "../financial/planning-integrity.js";
import { scheduledLoanDates } from "../financial/planning-calculations.js";
import { upsert } from "./helpers.js";

export function saveLoan(
  data: Dataset,
  loan: Loan,
  balance: number,
  date: string,
) {
  const previous = data.accounts.find(({ id }) => id === loan.liabilityId);
  if (
    previous &&
    (balance !== previous.openingBalance || date !== previous.openingDate)
  )
    return "Opening principal and its date are fixed after creation.";
  const liability = accountSchema.safeParse({
    id: loan.liabilityId,
    name: loan.name,
    type: "loan",
    institution: loan.lender,
    lastFour: "",
    openingDate: date,
    openingBalance: balance,
    color: "#a48bfc",
    icon: "car",
    notes: loan.notes,
    archived: false,
  });
  if (!liability.success) return "Enter valid opening principal and date.";
  return {
    data: {
      ...data,
      accounts: upsert(data.accounts, liability.data),
      planning: { ...data.planning, loans: upsert(data.planning.loans, loan) },
    },
    message: "Loan saved.",
  };
}

export function eligibleLoanMatch(data: Dataset, row: Transaction) {
  return (
    row.type === "expense" &&
    !row.eventId &&
    !loanLinkFor(data, row) &&
    !data.planning.occurrences.some(
      ({ transactionId }) => transactionId === row.id,
    ) &&
    !data.transactions.some(
      (tx) => tx.type === "refund" && tx.originalTransactionId === row.id,
    )
  );
}
export type PaymentInput = {
  loanId: string;
  date: string;
  due?: string;
  kind: LoanPayment["kind"];
  accountId: string;
  principal: number;
  interest: number;
  fee: number;
  categoryId?: string;
  notes: string;
  current?: string;
  match?: string;
};

export function recordLoanPayment(
  data: Dataset,
  input: PaymentInput,
): string | { data: Dataset; message: string } {
  const loan = data.planning.loans.find(({ id }) => id === input.loanId);
  const account = data.accounts.find(({ id }) => id === input.accountId);
  const liability = data.accounts.find(({ id }) => id === loan?.liabilityId);
  const existing = data.planning.loanPayments.find(
    ({ id }) => id === input.current,
  );
  if (
    !loan ||
    (!existing && loan.status !== "Active") ||
    !liability ||
    !isAsset(account) ||
    account.archived ||
    input.date < account.openingDate ||
    input.date < liability.openingDate
  )
    return "Choose an active loan, asset account and valid posting date.";
  if (input.current && (!existing || existing.loanId !== loan.id))
    return "The payment no longer exists.";
  if (existing?.matchedExpense)
    return "Reverse this match before entering a new split.";
  const due = input.kind === "EMI" ? input.due : undefined;
  if (
    input.kind === "EMI" &&
    (!due ||
      due < liability.openingDate ||
      !scheduledLoanDates(loan).includes(due))
  )
    return "Choose a scheduled installment.";
  if (
    due &&
    data.planning.loanPayments.some(
      (row) =>
        row.id !== existing?.id && row.loanId === loan.id && row.due === due,
    )
  )
    return "This installment already has a recorded payment.";
  const { principal, interest, fee } = input;
  if (
    [principal, interest, fee].some(
      (value) => !Number.isSafeInteger(value) || value < 0,
    ) ||
    !Number.isSafeInteger(principal + interest + fee) ||
    principal + interest + fee <= 0
  )
    return "Enter a positive payment split in INR with up to two decimals.";
  const matched = input.match
    ? data.transactions.find(({ id }) => id === input.match)
    : undefined;
  if (
    input.match &&
    (!matched ||
      !eligibleLoanMatch(data, matched) ||
      input.kind === "Disbursement" ||
      existing ||
      matched.accountId !== account.id ||
      matched.date !== input.date ||
      matched.amountInPaise !== principal + interest + fee)
  )
    return "The matched expense must have the same posting date, account and total, with no existing commitments or refunds.";
  const oldIds = new Set(existing ? paymentRows(existing) : []);
  const oldRows = new Map(
    data.transactions
      .filter(({ id }) => oldIds.has(id))
      .map((row) => [row.id, row]),
  );
  const target = matched
    ? interest
      ? "interestId"
      : fee
        ? "feeId"
        : "principalId"
    : undefined;
  const category =
    data.categories.find(
      (row) =>
        row.id === (input.categoryId ?? UNCATEGORIZED) &&
        row.type === "expense" &&
        !row.archived,
    ) ?? data.categories.find((row) => row.type === "expense" && !row.archived);
  if ((interest || fee) && !category)
    return "Choose an active expense category for the charges.";
  const payment: LoanPayment = {
    id: existing?.id ?? newFinancialId(),
    loanId: loan.id,
    kind: input.kind,
    date: input.date,
    due,
    matchedExpense: matched,
  };
  const timestamp = new Date().toISOString();
  const rows: Transaction[] = [];
  for (const [key, amount, label] of [
    ["principalId", principal, "Principal"],
    ["interestId", interest, "Interest"],
    ["feeId", fee, "Fee"],
  ] as const) {
    if (!amount) continue;
    const previous =
      key === target ? matched : oldRows.get(existing?.[key] ?? "");
    const common = {
      id: previous?.id ?? newFinancialId(),
      source: previous?.source ?? "manual",
      externalId: previous?.externalId,
      statement: previous?.statement,
      editRevision:
        previous?.source === "statement_import" ||
        previous?.source === "statement"
          ? (previous.editRevision ?? 0) + 1
          : undefined,
      createdAt: previous?.createdAt ?? timestamp,
      updatedAt: timestamp,
      merchant: loan.lender,
      description: loan.name + " · " + label,
      notes: input.notes,
      amountInPaise: amount,
      date: input.date,
      accountId: account.id,
      paymentMethod: previous?.paymentMethod ?? "Bank transfer",
    };
    const entry = transactionSchema.safeParse(
      key === "principalId"
        ? {
            ...common,
            type: "transfer",
            accountId:
              input.kind === "Disbursement" ? liability.id : account.id,
            destinationAccountId:
              input.kind === "Disbursement" ? account.id : liability.id,
          }
        : {
            ...common,
            type: "expense",
            categoryId: category?.id,
            expenseClassification: "essential",
          },
    );
    if (!entry.success) return "The payment contains invalid ledger details.";
    payment[key] = entry.data.id;
    rows.push(entry.data);
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  const transactions = data.transactions.flatMap((row) => {
    const replacement = byId.get(row.id);
    if (replacement) {
      byId.delete(row.id);
      return [replacement];
    }
    return oldIds.has(row.id) ? [] : [row];
  });
  transactions.push(...byId.values());
  const next = {
    ...data,
    transactions,
    planning: {
      ...data.planning,
      loanPayments: upsert(data.planning.loanPayments, payment),
    },
  };
  return (
    datasetIssue(next) ?? { data: next, message: "Loan movement recorded." }
  );
}

export function reverseLoanPayment(data: Dataset, payment: LoanPayment) {
  const current = data.planning.loanPayments.find(
    ({ id }) => payment.id === id,
  );
  if (!current) return "This payment no longer exists.";
  const ids = new Set(paymentRows(current));
  if (
    data.transactions.some(
      (row) => row.type === "refund" && ids.has(row.originalTransactionId),
    )
  )
    return "Resolve linked refunds before reversing this payment.";
  const original = current.matchedExpense;
  const next = {
    ...data,
    transactions: data.transactions.flatMap((row) => {
      if (row.id === original?.id)
        return [
          {
            ...original,
            updatedAt: new Date().toISOString(),
            editRevision:
              original.source === "statement_import" ||
              original.source === "statement"
                ? (row.editRevision ?? 0) + 1
                : original.editRevision,
          },
        ];
      return ids.has(row.id) ? [] : [row];
    }),
    planning: {
      ...data.planning,
      loanPayments: data.planning.loanPayments.filter(
        ({ id }) => id !== current.id,
      ),
    },
  };
  return (
    datasetIssue(next) ?? { data: next, message: "Loan movement reversed." }
  );
}
