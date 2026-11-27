import {
  affectsAccount,
  expenseAmount,
  indexById,
  matchesScope,
  monthRange,
  offsetPeriod,
  originalExpense,
  summarizeAccount,
  summarizeLedger,
  totalsByCategory,
  transactionCategory,
  withinRange,
} from "@/features/financial/calculations";
import { contributionIncome } from "@/features/financial/event-calculations";
import {
  accountLabels,
  transactionLabels,
  type Dataset,
  type DateRange,
  type ExpenseScope,
  type FinancialPreferences,
  type Transaction,
  type TransactionType,
} from "@/features/financial/model";
import {
  budgetOverview,
  listOccurrences,
  loanOutstanding,
  reservedSavings,
  trackedWorth,
} from "@/features/financial/planning-calculations";
import { isAsset, paymentRows } from "@/features/financial/planning-integrity";
import { monthLabel } from "@/utils/format";

export const reportTypes = [
  "Income and expenses",
  "Monthly cash flow",
  "Category spending",
  "Account activity",
  "Event expenses",
  "Budget performance",
  "Recurring commitments",
  "Savings goals",
  "Loan repayments",
  "Tracked net worth",
  "Annual financial summary",
] as const;
export type ReportType = (typeof reportTypes)[number];
export type Filters = {
  account: string;
  category: string;
  subcategory: string;
  type: TransactionType | "";
  event: string;
  scope: ExpenseScope;
};
export type ReportRow = {
  id: string;
  label: string;
  date?: string;
  values: number[];
};
type Report = {
  description: string;
  columns: string[];
  rows: ReportRow[];
  metrics: { label: string; value: number }[];
};
const row = (
  id: string,
  label: string,
  values: number[],
  date?: string,
): ReportRow => ({ id, label, values, date });
const metrics = (labels: string[], values: number[]) =>
  labels.map((label, i) => ({ label, value: values[i] }));
export function periodRange(
  period: FinancialPreferences["reportPeriod"],
  month: string,
  yearStart = 4,
): DateRange {
  const current = monthRange(month),
    year = Number(month.slice(0, 4));
  if (period === "Previous month") return monthRange(offsetPeriod(month, -1));
  if (period === "Last three months" || period === "Last six months")
    return {
      ...current,
      from: monthRange(
        offsetPeriod(month, period === "Last three months" ? -2 : -5),
      ).from,
    };
  if (period === "Calendar year")
    return { from: year + "-01-01", to: year + "-12-31" };
  if (period === "Indian financial year") {
    const first =
      year -
      (Number(month.slice(-2)) < yearStart ? 1 : 0) +
      "-" +
      String(yearStart).padStart(2, "0");
    return {
      from: monthRange(first).from,
      to: monthRange(offsetPeriod(first, 11)).to,
    };
  }
  return current;
}

export function reportTransactions(
  data: Dataset,
  range: DateRange,
  filter: Filters,
) {
  const index = indexById(data.transactions);
  return withinRange(data.transactions, range).filter((tx) => {
    const original = originalExpense(tx, index);
    const categorized = original ?? (tx.type === "income" ? tx : undefined);
    return (
      (!filter.account || affectsAccount(tx, filter.account)) &&
      (!filter.type || tx.type === filter.type) &&
      (!filter.category ||
        transactionCategory(tx, index)?.categoryId === filter.category) &&
      (!filter.subcategory ||
        categorized?.subcategoryId === filter.subcategory) &&
      (!filter.event ||
        (original?.eventId ??
          (tx.type === "income" ? tx.eventId : undefined)) === filter.event) &&
      matchesScope(tx, index, filter.scope)
    );
  });
}

export function cashFlow(
  data: Dataset,
  entries: Transaction[],
  selected: string,
) {
  const accounts = indexById(data.accounts);
  const loanLegs = new Map(
    data.planning.loanPayments.flatMap((payment) =>
      paymentRows(payment).map((id) => [id, payment] as const),
    ),
  );
  const out = {
    income: 0,
    expenses: 0,
    refunds: 0,
    proceeds: 0,
    principal: 0,
    interest: 0,
    internalIn: 0,
    internalOut: 0,
    internal: 0,
    settledCard: 0,
    inflow: 0,
    outflow: 0,
    net: 0,
  };
  for (const tx of entries) {
    const amount = tx.amountInPaise,
      payment = loanLegs.get(tx.id);
    if (tx.type === "transfer") {
      const incoming = tx.destinationAccountId === selected;
      if (payment?.principalId === tx.id) {
        if (payment.kind === "Disbursement") {
          out.proceeds += amount;
          if (!selected || incoming) out.inflow += amount;
          else out.outflow += amount;
        } else {
          out.principal += amount;
          if (selected && incoming) out.inflow += amount;
          else out.outflow += amount;
        }
      } else if (
        !selected &&
        isAsset(accounts.get(tx.accountId)) &&
        accounts.get(tx.destinationAccountId)?.type === "credit"
      ) {
        out.settledCard += amount;
        out.outflow += amount;
      } else if (
        !selected &&
        accounts.get(tx.accountId)?.type === "credit" &&
        isAsset(accounts.get(tx.destinationAccountId))
      ) {
        out.inflow += amount;
      } else {
        out.internal += amount;
        if (selected) {
          if (incoming) {
            out.internalIn += amount;
            out.inflow += amount;
          } else {
            out.internalOut += amount;
            out.outflow += amount;
          }
        }
      }
      continue;
    }
    if (!selected && !isAsset(accounts.get(tx.accountId))) continue;
    if (tx.type === "income") {
      out.income += amount;
      out.inflow += amount;
    }
    if (tx.type === "refund") {
      out.refunds += amount;
      out.inflow += amount;
    }
    if (tx.type === "expense") {
      out.outflow += amount;
      if (payment?.interestId === tx.id) out.interest += amount;
      else out.expenses += amount;
    }
  }
  out.net = out.inflow - out.outflow;
  return out;
}

export function makeReport(
  type: ReportType,
  data: Dataset,
  range: DateRange,
  filter: Filters,
  today: string,
): Report {
  const entries = reportTransactions(data, range, filter),
    index = indexById(data.transactions),
    categories = indexById(data.categories);
  const selection = new Set(entries.map(({ id }) => id));
  const months: string[] = [];
  for (
    let month = range.from.slice(0, 7);
    month <= range.to.slice(0, 7) && months.length < 3612;
    month = offsetPeriod(month, 1)
  )
    months.push(month);
  const income = summarizeLedger(entries, index),
    totals = totalsByCategory(entries, index, filter.scope);
  const categoryRows = [...totals]
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([id, value]) =>
      row(id, categories.get(id)?.name ?? "Uncategorized", [value.amount]),
    );
  const monthlyRows = months.map((month) => {
    const output = summarizeLedger(
      entries.filter((tx) => tx.date.startsWith(month)),
      index,
    );
    return row(
      month,
      monthLabel(month),
      [
        output.income,
        output.regular,
        output.event,
        output.expenses,
        output.surplus,
      ],
      month + "-01",
    );
  });
  const baseMetrics = metrics(
    ["Income", "Net expenses", "Income minus expenses"],
    [income.income, income.expenses, income.surplus],
  );
  switch (type) {
    case "Income and expenses": {
      const sources = new Map<string, number>();
      entries
        .filter((tx) => tx.type === "income")
        .forEach((tx) =>
          sources.set(
            tx.merchant,
            (sources.get(tx.merchant) ?? 0) + tx.amountInPaise,
          ),
        );
      return {
        description:
          "Income sources and spending categories within the selected period. Transfers and principal repayments are excluded.",
        columns: [
          "Income",
          "Regular expenses",
          "Event expenses",
          "Net expenses",
          "Income minus expenses",
        ],
        rows: [
          ...monthlyRows,
          ...categoryRows.map((item) => ({
            ...item,
            id: "category:" + item.id,
            label: "Category · " + item.label,
            values: [0, 0, 0, item.values[0], 0],
          })),
          ...[...sources].map(([label, amount]) =>
            row("source:" + label, "Income source · " + label, [
              amount,
              0,
              0,
              0,
              0,
            ]),
          ),
        ],
        metrics: baseMetrics,
      };
    }
    case "Annual financial summary":
      return {
        description: "Monthly activity in the selected year or custom period.",
        columns: [
          "Income",
          "Regular expenses",
          "Event expenses",
          "Net expenses",
          "Income minus expenses",
        ],
        rows: monthlyRows,
        metrics: baseMetrics,
      };
    case "Monthly cash flow": {
      const columns = [
        "External income",
        "External expense outflow",
        "Loan proceeds",
        "Loan principal repaid",
        "Interest paid",
        "Refunds received",
        "Card settlements",
        "Internal transfers",
        "Internal inflows",
        "Internal outflows",
        "Total cash inflow",
        "Total cash outflow",
        "Net movement",
      ];
      const flow = cashFlow(data, entries, filter.account);
      return {
        description: filter.account
          ? "Account activity includes both directions of internal transfers. For liabilities, inflow reduces the outstanding balance."
          : "Consolidated cash includes asset-account movements. Internal asset transfers cancel, and credit card settlements count when paid.",
        columns,
        rows: months.map((month) => {
          const item = cashFlow(
            data,
            entries.filter((tx) => tx.date.startsWith(month)),
            filter.account,
          );
          return row(
            month,
            monthLabel(month),
            [
              item.income,
              item.expenses,
              item.proceeds,
              item.principal,
              item.interest,
              item.refunds,
              item.settledCard,
              item.internal,
              item.internalIn,
              item.internalOut,
              item.inflow,
              item.outflow,
              item.net,
            ],
            month + "-01",
          );
        }),
        metrics: metrics(columns.slice(-3), [
          flow.inflow,
          flow.outflow,
          flow.net,
        ]),
      };
    }
    case "Category spending":
      return {
        description:
          "Category totals use net expenses, with refunds applied on their own posting dates.",
        columns: ["Net expenses"],
        rows: categoryRows,
        metrics: metrics(["Net expenses"], [income.expenses]),
      };
    case "Account activity":
      return {
        description:
          "Selected ledger activity with asset and liability movements shown in each account’s own direction.",
        columns: ["Inflows", "Outflows", "Net movement"],
        metrics: baseMetrics,
        rows: data.accounts
          .filter((account) => !filter.account || filter.account === account.id)
          .map((account) => {
            const balance = summarizeAccount(account, entries, range.to);
            return row(
              account.id,
              account.name + " · " + accountLabels[account.type],
              [
                balance.inflows,
                balance.outflows,
                balance.inflows - balance.outflows,
              ],
            );
          }),
      };
    case "Event expenses":
      return {
        description:
          "Ledger-backed event spending and contributions. Event budget is the current plan.",
        columns: ["Event budget", "Net expenses", "Contribution income"],
        metrics: metrics(["Net event expenses"], [income.event]),
        rows: data.events
          .filter((event) => !filter.event || event.id === filter.event)
          .map((event) => {
            const activity = entries.filter(
              (tx) =>
                (originalExpense(tx, index)?.eventId ??
                  (tx.type === "income" ? tx.eventId : undefined)) === event.id,
            );
            return row(event.id, event.name, [
              event.budget ?? 0,
              activity.reduce((sum, tx) => sum + expenseAmount(tx), 0),
              contributionIncome(activity),
            ]);
          }),
      };
    case "Budget performance":
      return {
        description:
          "Budget limits are monthly regular-spending plans. Actual spending reflects the selected transaction filters.",
        columns: ["Monthly plan", "Actual regular expenses", "Remaining"],
        metrics: metrics(["Regular spending"], [income.regular]),
        rows: months
          .filter((month) => budgetOverview(data, month).budget)
          .map((month) => {
            const plan = budgetOverview(data, month).budget!.amount;
            const actual = summarizeLedger(
              entries.filter((tx) => tx.date.startsWith(month)),
              index,
              "regular",
            ).regular;
            return row(
              month,
              monthLabel(month),
              [plan, actual, plan - actual],
              month + "-01",
            );
          }),
      };
    case "Recurring commitments": {
      const occurrences = listOccurrences(data, range, today).filter(
        ({ item, occurrence }) =>
          (!filter.account || filter.account === item.accountId) &&
          (!filter.category || filter.category === item.categoryId) &&
          (!filter.subcategory || filter.subcategory === item.subcategoryId) &&
          !filter.event &&
          filter.scope !== "event" &&
          (!filter.type || filter.type === "expense") &&
          (!occurrence.transactionId ||
            selection.has(occurrence.transactionId) ||
            (!filter.account && !filter.category && !filter.subcategory)),
      );
      return {
        description:
          "Expected recurring bills and their posted payments. EMI schedules appear in Loans & Debts.",
        columns: ["Expected", "Recorded expense"],
        rows: occurrences.map(({ item, occurrence, status }) =>
          row(
            occurrence.id,
            item.name + " · " + status,
            [
              status === "Skipped" ? 0 : item.amount,
              index.get(occurrence.transactionId ?? "")?.amountInPaise ?? 0,
            ],
            occurrence.due,
          ),
        ),
        metrics: metrics(
          ["Open commitments"],
          [
            occurrences
              .filter(({ status }) => status !== "Paid" && status !== "Skipped")
              .reduce((sum, { item }) => sum + item.amount, 0),
          ],
        ),
      };
    }
    case "Savings goals":
      return {
        description:
          "Goal reservations as of the period end. Account filters apply to funding records. Category, event, scope and transaction type apply only to ledger reports.",
        columns: ["Target", "Reserved at period end", "Remaining"],
        metrics: metrics(
          ["Reserved at period end"],
          [
            reservedSavings(data, {
              accountId: filter.account,
              through: range.to,
            }),
          ],
        ),
        rows: data.planning.goals
          .filter(
            (goal) =>
              goal.start <= range.to &&
              (!filter.account ||
                goal.linkedAccountId === filter.account ||
                data.planning.savings.some(
                  (row) =>
                    row.goalId === goal.id &&
                    row.accountId === filter.account &&
                    row.date <= range.to,
                )),
          )
          .map((goal) => {
            const reserved = reservedSavings(data, {
              goalId: goal.id,
              accountId: filter.account,
              through: range.to,
            });
            return row(
              goal.id,
              goal.name,
              [goal.amount, reserved, Math.max(0, goal.amount - reserved)],
              goal.target,
            );
          }),
      };
    case "Loan repayments": {
      const loans = indexById(data.planning.loans),
        sum = (id?: string) =>
          id && selection.has(id) ? (index.get(id)?.amountInPaise ?? 0) : 0;
      const rows = data.planning.loanPayments
        .filter((payment) =>
          paymentRows(payment).some((id) => selection.has(id)),
        )
        .map((payment) =>
          row(
            payment.id,
            (loans.get(payment.loanId)?.name ?? "Loan") + " · " + payment.kind,
            [
              payment.kind === "Disbursement" ? sum(payment.principalId) : 0,
              payment.kind === "Disbursement" ? 0 : sum(payment.principalId),
              sum(payment.interestId),
              sum(payment.feeId),
            ],
            payment.date,
          ),
        );
      const columns = [
        "Loan proceeds",
        "Principal paid",
        "Interest paid",
        "Fees paid",
      ];
      return {
        description:
          "Posted borrowing and payment components. Outstanding reflects dated loan ledger balances at the period end.",
        columns,
        rows,
        metrics: [
          ...metrics(
            columns,
            columns.map((_, i) =>
              rows.reduce((sum, row) => sum + row.values[i], 0),
            ),
          ),
          {
            label: "Outstanding at period end",
            value: data.planning.loans
              .filter(
                (loan) =>
                  !filter.account ||
                  [loan.accountId, loan.liabilityId].includes(filter.account),
              )
              .reduce(
                (sum, loan) => sum + loanOutstanding(data, loan, range.to),
                0,
              ),
          },
        ],
      };
    }
    case "Tracked net worth": {
      const scoped = filter.account
        ? {
            ...data,
            accounts: data.accounts.filter(({ id }) => id === filter.account),
          }
        : data;
      const columns = [
        "Tracked assets",
        "Tracked liabilities",
        "Tracked net worth",
      ];
      const end = trackedWorth(scoped, range.to);
      return {
        description:
          "Historic snapshots use recorded opening balances and movements. External property and untracked assets are excluded. Account filter applies to balances.",
        columns,
        metrics: metrics(columns, [end.assets, end.liabilities, end.net]),
        rows: months.flatMap((month) => {
          const date =
            monthRange(month).to > range.to ? range.to : monthRange(month).to;
          if (!scoped.accounts.some((account) => account.openingDate <= date))
            return [];
          const worth = trackedWorth(scoped, date);
          return [
            row(
              month,
              monthLabel(month),
              [worth.assets, worth.liabilities, worth.net],
              date,
            ),
          ];
        }),
      };
    }
  }
}

export function reportInsights(
  data: Dataset,
  entries: Transaction[],
  range: DateRange,
) {
  const index = indexById(data.transactions),
    categories = indexById(data.categories);
  const highest = [...totalsByCategory(entries, index)]
    .filter(([, item]) => item.amount > 0)
    .sort((a, b) => b[1].amount - a[1].amount)[0];
  const largest = entries
    .filter((tx) => tx.type === "expense")
    .sort((a, b) => expenseAmount(b) - expenseAmount(a))[0];
  const budget = budgetOverview(data, range.to.slice(0, 7));
  const remaining = budget.remaining ?? 0;
  return [
    highest && {
      label:
        "Highest spending category · " +
        (categories.get(highest[0])?.name ?? "Uncategorized"),
      amount: highest[1].amount,
    },
    largest && {
      label: "Largest expense · " + largest.merchant,
      amount: largest.amountInPaise,
    },
    remaining < 0
      ? { label: "Selected month budget overspend", amount: -remaining }
      : undefined,
  ].filter((item) => item !== undefined);
}
export function csvText(rows: (string | number)[][]) {
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        row
          .map((value) => {
            const text = String(value);
            const firstContent = [...text].find(
              (character) =>
                character.charCodeAt(0) > 31 && !/\s/u.test(character),
            );
            const safe =
              typeof value === "string" &&
              ((firstContent !== undefined && "=+-@".includes(firstContent)) ||
                /^[\t\r\n]/u.test(text))
                ? "'" + text
                : text;
            return '"' + safe.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n")
  );
}
export function downloadLocal(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const transactionCSV = (entries: Transaction[]) =>
  csvText([
    [
      "ID",
      "Date",
      "Type",
      "Merchant",
      "Amount (INR)",
      "Account ID",
      "Source",
      "Notes",
    ],
    ...entries.map((tx) => [
      tx.id,
      tx.date,
      transactionLabels[tx.type],
      tx.merchant,
      tx.amountInPaise / 100,
      tx.accountId,
      tx.source,
      tx.notes,
    ]),
  ]);
