import { lazy, Suspense, useState } from "react";
import { addDays, format, parseISO } from "date-fns";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { selectMonth, useAppDispatch, useAppSelector } from "@/app/store";
import { financeApi } from "@/app/finance-api";
import { apiError } from "@/app/api";
import { useWorkspaceData } from "@/app/workspace-context";

import {
  EmptyState,
  FinanceIcon,
  PageHeader,
  SummaryCards,
  TransactionList,
} from "@/components/common/finance-ui";
import { MonthPicker } from "@/components/common/month-picker";
import { Button } from "@/components/ui/button";
import { CashFlow, SpendingBreakdown } from "@/features/dashboard/charts";
import {
  dateOnly,
  expenseAmount,
  indexById,
  matchesScope,
  monthRange,
  offsetPeriod,
  originalExpense,
  percentageChange,
  previousRange,
  rangeDays,
  summarizeLedger,
  totalsByCategory,
  withinRange,
} from "@/features/financial/calculations";
import {
  dateSchema,
  monthSchema,
  type DateRange,
  type ExpenseScope,
  type Transaction,
} from "@/features/financial/model";
import { TransactionDetails } from "@/features/transactions/transaction-details";
import { dayLabel, inr, monthLabel } from "@/utils/format";
import { contributionIncome } from "@/features/financial/event-calculations";

const TransactionForm = lazy(
  () => import("@/features/transactions/transaction-form"),
);
type Point = { label: string; amount: number; color?: string };
const scopeLabels = {
  all: "All expenses",
  regular: "Regular expenses",
  event: "Event expenses",
};
const grid = (
  <CartesianGrid
    vertical={false}
    stroke="var(--border)"
    strokeDasharray="4 5"
  />
);
const tooltip = (
  <Tooltip
    contentStyle={{
      background: "var(--surface-raised)",
      color: "var(--text)",
      border: "1px solid var(--border)",
      borderRadius: 10,
    }}
    itemStyle={{ color: "var(--text)" }}
    formatter={(value) =>
      typeof value === "number" ? inr(value) : String(value)
    }
  />
);
const axisStyle = { fill: "var(--muted)", fontSize: 11 };
const axisMoney = (value: number) =>
  Math.abs(value) >= 100000
    ? "₹" + Number((value / 100000).toFixed(1)) + "k"
    : inr(value);

function AnalysisChart({
  title,
  description,
  data,
  line = false,
}: {
  title: string;
  description: string;
  data: Point[];
  line?: boolean;
}) {
  return (
    <section className="panel finance-analysis">
      <header className="panel-header">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </header>
      {data.length ? (
        <>
          <div className="finance-chart">
            <ResponsiveContainer height="100%" width="100%" minWidth={0}>
              {line ? (
                <LineChart
                  data={data}
                  accessibilityLayer
                  margin={{ top: 7, right: 12, bottom: 0, left: 0 }}
                >
                  {grid}
                  <XAxis
                    dataKey="label"
                    tick={axisStyle}
                    minTickGap={22}
                    tickLine={false}
                  />
                  <YAxis
                    width={63}
                    tick={axisStyle}
                    tickFormatter={axisMoney}
                    tickLine={false}
                  />
                  {tooltip}
                  <ReferenceLine y={0} stroke="var(--border)" />
                  <Line
                    type="linear"
                    dataKey="amount"
                    name="Net spending"
                    stroke="var(--violet)"
                    strokeWidth={2}
                    dot={data.length === 1}
                    isAnimationActive={false}
                  />
                </LineChart>
              ) : (
                <BarChart
                  data={data}
                  accessibilityLayer
                  margin={{ top: 7, right: 8, bottom: 0, left: 0 }}
                >
                  {grid}
                  <XAxis dataKey="label" tick={axisStyle} tickLine={false} />
                  <YAxis
                    width={63}
                    tick={axisStyle}
                    tickFormatter={axisMoney}
                    tickLine={false}
                  />
                  {tooltip}
                  <ReferenceLine y={0} stroke="var(--border)" />
                  <Bar
                    name="Amount"
                    dataKey="amount"
                    maxBarSize={48}
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  >
                    {data.map(({ label, color }) => (
                      <Cell key={label} fill={color ?? "var(--violet)"} />
                    ))}
                  </Bar>
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
          {!line && (
            <ul className="finance-chart-values">
              {data.map(({ label, amount }) => (
                <li key={label}>
                  <span>{label}</span>
                  <strong>{inr(amount)}</strong>
                </li>
              ))}
            </ul>
          )}
          {line && (
            <p className="empty-text">
              Use Daily expense breakdown below for the underlying day totals.
            </p>
          )}
        </>
      ) : (
        <p className="empty-text">
          No spending records in this period and scope.
        </p>
      )}
    </section>
  );
}

function changeLabel(current: number, previous: number, comparable: boolean) {
  if (!comparable) return "No prior activity";
  const percent = percentageChange(current, previous);
  if (percent === null) return current === 0 ? "No change" : "No prior amount";
  if (percent === 0) return "No change";
  return (percent > 0 ? "+" : "") + percent.toFixed(1) + "%";
}

function DayEntries({
  date,
  scope,
  select,
}: {
  date: string;
  scope: ExpenseScope;
  select: (row: Transaction, related: Transaction[]) => void;
}) {
  const [page, setPage] = useState(1);
  const query = financeApi.useTransactionsQuery({
    from: date,
    to: date,
    scope,
    spending: "true",
    page,
    pageSize: 25,
  });
  const data = query.currentData?.data;
  if (query.isError)
    return (
      <p role="alert">
        {apiError(query.error).message}{" "}
        <Button onClick={() => void query.refetch()}>Retry day</Button>
      </p>
    );
  if (!data) return <p role="status">Loading daily transactions…</p>;
  return (
    <>
      <TransactionList
        rows={data.items}
        onSelect={(row) => select(row, data.related)}
      />
      {data.pagination.totalPages > 1 && (
        <div className="finance-actions">
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous page
          </Button>
          <span>
            Page {page} of {data.pagination.totalPages}
          </span>
          <Button
            disabled={page >= data.pagination.totalPages}
            onClick={() => setPage(page + 1)}
          >
            Next page
          </Button>
        </div>
      )}
    </>
  );
}

export function MonthlyExpensesPage() {
  const data = useAppSelector((state) => state.financial.data);
  const month = useAppSelector((state) => state.workspace.month);
  const dispatch = useAppDispatch();
  const [custom, setCustom] = useState(false);
  const [dates, setDates] = useState<DateRange>(() => monthRange(month));
  const [scope, setScope] = useState<ExpenseScope>("all");
  const [add, setAdd] = useState(false);
  const [detail, setDetail] = useState<string>();
  const [remoteDetail, setRemoteDetail] = useState<{
    row: Transaction;
    related: Transaction[];
  }>();
  const [expanded, setExpanded] = useState<string>();
  const valid =
    !custom ||
    (dateSchema.safeParse(dates.from).success &&
      dateSchema.safeParse(dates.to).success &&
      dates.from <= dates.to);
  const range = custom ? dates : monthRange(month);
  const authenticated = Boolean(useWorkspaceData());
  const request = financeApi.useMonthlyQuery(
    custom ? { ...range, scope } : { month, scope },
    { skip: !authenticated || !valid },
  );
  const official = request.currentData?.data;
  const anchor = valid ? range.to.slice(0, 7) : month;
  const previousMonth = offsetPeriod(month, -1);
  const priorRange = valid
    ? custom
      ? previousRange(range)
      : monthRange(previousMonth)
    : monthRange(month);
  const ledger = data.transactions;
  const index = indexById(ledger);
  const entries = valid ? withinRange(ledger, range) : [];
  const contributions = official?.contributions ?? contributionIncome(entries);
  const prior = valid ? withinRange(ledger, priorRange) : [];
  const full = official?.full ?? summarizeLedger(entries, index);
  const summary = official?.totals ?? summarizeLedger(entries, index, scope);
  const before = official?.prior ?? summarizeLedger(prior, index, scope);
  const priorCount = official?.priorCount ?? prior.length;
  const entryCount = official?.entryCount ?? entries.length;
  const categories = official
    ? new Map(official.categories.map((row) => [row.id, row]))
    : totalsByCategory(entries, index, scope);
  const previousCategories = official
    ? new Map(official.priorCategories.map((row) => [row.id, row]))
    : totalsByCategory(prior, index, scope);
  const byCategory = data.categories
    .flatMap((category) => {
      const current = categories.get(category.id);
      const previous = previousCategories.get(category.id);
      return current || previous
        ? [
            {
              ...category,
              amount: current?.amount ?? 0,
              count: current?.count ?? 0,
              previous: previous?.amount ?? 0,
            },
          ]
        : [];
    })
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  const spending = entries.filter(
    (row) => expenseAmount(row) !== 0 && matchesScope(row, index, scope),
  );
  const daily = new Map<string, { amount: number; rows: Transaction[] }>();
  let essential = 0,
    discretionary = 0;
  for (const row of spending) {
    const day = daily.get(row.date) ?? { amount: 0, rows: [] };
    day.amount += expenseAmount(row);
    day.rows.push(row);
    daily.set(row.date, day);
    if (originalExpense(row, index)?.expenseClassification === "essential")
      essential += expenseAmount(row);
    else discretionary += expenseAmount(row);
  }
  const serverDays = new Map(
    official?.daily
      .filter((day) => day.spendingRows > 0)
      .map((day) => [day.date, day]),
  );
  const datesWithSpending = [
    ...(official ? serverDays.keys() : daily.keys()),
  ].sort();
  const days = valid ? rangeDays(range) : 0;
  const chartDates =
    days <= 62 && days > 0 && datesWithSpending.length
      ? Array.from({ length: days }, (_, i) =>
          dateOnly(addDays(parseISO(range.from), i)),
        )
      : datesWithSpending;
  const highest =
    official?.largest ??
    [...spending]
      .filter((row) => row.type === "expense")
      .sort((a, b) => b.amountInPaise - a.amountInPaise)[0];
  const highestCategory = byCategory.find(({ amount }) => amount > 0);
  const average = days ? Math.round(summary.expenses / days) : 0;
  const expenseDays =
    official?.daily.filter((day) => day.hasExpense).length ??
    new Set(
      spending.filter((row) => row.type === "expense").map(({ date }) => date),
    ).size;
  const comparison = [
    { label: "Income", current: summary.income, previous: before.income },
    { label: "Expenses", current: summary.expenses, previous: before.expenses },
    { label: "Surplus", current: summary.surplus, previous: before.surplus },
  ];
  const history = Array.from({ length: 6 }, (_, i) => {
    const period = offsetPeriod(anchor, i - 5);
    const sums =
      official?.history[i] ??
      summarizeLedger(withinRange(ledger, monthRange(period)), index, scope);
    return { month: period, label: monthLabel(period, "MMM"), ...sums };
  });
  const opened = remoteDetail?.row ?? (detail ? index.get(detail) : undefined);
  const nextMonth = offsetPeriod(month, 1);
  function navigateMonth(next: string) {
    dispatch(selectMonth(next));
    setCustom(false);
  }
  const drillPeriod = new URLSearchParams(custom ? range : { month });
  if (scope !== "all") drillPeriod.set("scope", scope);

  return (
    <div className="finance-page">
      {authenticated && request.isError && (
        <p role="alert">
          {apiError(request.error).message}{" "}
          <Button onClick={() => void request.refetch()}>Retry</Button>
        </p>
      )}
      {authenticated && request.isFetching && (
        <p role="status">Loading monthly report…</p>
      )}
      <PageHeader
        title="Monthly Expenses"
        description="See where spending goes and how it changes over time."
      >
        <Button variant="primary" onClick={() => setAdd(true)}>
          <Plus size={17} /> Add transaction
        </Button>
      </PageHeader>
      <section
        className="panel finance-period"
        aria-label="Report period and expense scope"
      >
        <div className="finance-inline">
          <Button
            className="icon-button"
            aria-label="Previous month"
            disabled={!monthSchema.safeParse(previousMonth).success}
            onClick={() => navigateMonth(previousMonth)}
          >
            <ChevronLeft size={17} />
          </Button>
          <MonthPicker
            label="Report month"
            calendar
            onChange={() => setCustom(false)}
          />
          <Button
            className="icon-button"
            aria-label="Next month"
            disabled={!monthSchema.safeParse(nextMonth).success}
            onClick={() => navigateMonth(nextMonth)}
          >
            <ChevronRight size={17} />
          </Button>
          <Button
            aria-pressed={custom}
            onClick={() => {
              if (!custom) setDates(monthRange(month));
              setCustom(!custom);
            }}
          >
            {custom ? "Use selected month" : "Custom date range"}
          </Button>
        </div>
        {custom && (
          <div className="finance-fields">
            <label>
              From
              <input
                type="date"
                value={dates.from}
                onChange={(e) => setDates({ ...dates, from: e.target.value })}
              />
            </label>
            <label>
              To
              <input
                type="date"
                value={dates.to}
                onChange={(e) => setDates({ ...dates, to: e.target.value })}
              />
            </label>
          </div>
        )}
        <div
          className="segments transaction-type-options"
          role="group"
          aria-label="Monthly expense scope"
        >
          {Object.entries(scopeLabels).map(([value, label]) => (
            <button
              type="button"
              key={value}
              aria-pressed={scope === value}
              onClick={() => setScope(value as ExpenseScope)}
            >
              {label}
            </button>
          ))}
        </div>
        {custom && (
          <p className="empty-text">
            The report uses the custom dates. Month navigation returns to a full
            month.
          </p>
        )}
      </section>
      {!valid ? (
        <div className="panel">
          <p role="alert" className="negative">
            Choose valid dates with the start on or before the end.
          </p>
        </div>
      ) : authenticated && !official ? null : (
        <>
          <p className="empty-text" aria-live="polite">
            {custom
              ? dayLabel(range.from) + " – " + dayLabel(range.to)
              : monthLabel(month)}{" "}
            · {scopeLabels[scope]}
            {contributions > 0 &&
              " · " + inr(contributions) + " event contribution income"}
          </p>
          <SummaryCards
            items={[
              {
                label: "Total income",
                value: inr(summary.income),
                tone: "positive",
              },
              { label: "Regular expenses", value: inr(full.regular) },
              { label: "Event expenses", value: inr(full.event) },
              {
                label: scope === "all" ? "Overall expenses" : "Scoped expenses",
                value: inr(summary.expenses),
                tone: "negative",
              },
              {
                label: scope === "all" ? "Monthly surplus" : "Surplus in scope",
                value: inr(summary.surplus),
              },
              { label: "Average daily expenses", value: inr(average) },
            ]}
          />
          <section className="panel finance-comparison">
            <header className="panel-header">
              <div>
                <h2>
                  {custom ? "Previous period comparison" : "Monthly comparison"}
                </h2>
                <p>
                  {custom
                    ? dayLabel(priorRange.from) +
                      " – " +
                      dayLabel(priorRange.to)
                    : monthLabel(previousMonth)}
                </p>
              </div>
            </header>
            <dl className="finance-facts">
              {comparison.map(({ label, current, previous }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {changeLabel(current, previous, priorCount > 0)}
                    <small>
                      {inr(current)} vs {inr(previous)}
                    </small>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          {!entryCount && (!authenticated || official) && (
            <div className="panel">
              <EmptyState
                title="No transactions in this period"
                description="Choose another period or add a transaction."
              >
                <Button onClick={() => setAdd(true)}>Add transaction</Button>
              </EmptyState>
            </div>
          )}
          <div className="finance-analysis-grid">
            <AnalysisChart
              title="Daily spending trend"
              description={
                days > 62
                  ? "Net spending on days with recorded activity"
                  : "Net spending by date, including refund credits"
              }
              data={chartDates.map((date) => ({
                label: format(parseISO(date), "dd MMM"),
                amount:
                  serverDays.get(date)?.expenses ??
                  daily.get(date)?.amount ??
                  0,
              }))}
              line
            />
            <AnalysisChart
              title="Income versus expenses"
              description="Cash flow for the selected period"
              data={[
                {
                  label: "Income",
                  amount: summary.income,
                  color: "var(--chart-income)",
                },
                {
                  label: "Expenses",
                  amount: summary.expenses,
                  color: "var(--chart-expense)",
                },
              ]}
            />
            <SpendingBreakdown
              fixedScope={scope}
              totalsForScope={() =>
                byCategory.filter(({ amount }) => amount !== 0)
              }
            />
            <CashFlow
              data={history}
              month={anchor}
              title="Six-month spending comparison"
              subtitle={
                "Last six calendar months through " + monthLabel(anchor)
              }
            />
            <AnalysisChart
              title="Essential versus non-essential"
              description="Net spending by expense classification"
              data={[
                {
                  label: "Essential",
                  amount: official?.essential ?? essential,
                  color: "var(--chart-income)",
                },
                {
                  label: "Non-essential",
                  amount: official?.discretionary ?? discretionary,
                  color: "var(--chart-expense)",
                },
              ]}
            />
            <AnalysisChart
              title="Regular versus event"
              description="Full period context across both expense scopes"
              data={[
                {
                  label: "Regular",
                  amount: full.regular,
                  color: "var(--chart-expense)",
                },
                {
                  label: "Event",
                  amount: full.event,
                  color: "var(--chart-income)",
                },
              ]}
            />
          </div>
          <section className="panel">
            <header className="panel-header">
              <div>
                <h2>Category comparison</h2>
                <p>
                  Select a category to see its transactions for this period.
                </p>
              </div>
            </header>
            {byCategory.length ? (
              <ul className="finance-breakdown">
                {byCategory.map((category) => {
                  const params = new URLSearchParams(drillPeriod);
                  params.set("category", category.id);
                  return (
                    <li key={category.id}>
                      <FinanceIcon
                        icon={category.icon}
                        color={category.color}
                      />
                      <div className="finance-grow">
                        <Link
                          className="text-button"
                          to={"/transactions?" + params}
                        >
                          {category.name}
                        </Link>
                        <small>{category.count} transactions</small>
                      </div>
                      <div>
                        <strong>{inr(category.amount)}</strong>
                        <small>
                          {summary.expenses > 0
                            ? (
                                (category.amount * 100) /
                                summary.expenses
                              ).toFixed(1) + "% of net spending"
                            : "Share unavailable"}
                        </small>
                      </div>
                      <div>
                        <strong>
                          {changeLabel(
                            category.amount,
                            category.previous,
                            priorCount > 0,
                          )}
                        </strong>
                        <small>Prior {inr(category.previous)}</small>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="empty-text">
                No expense categories for these periods.
              </p>
            )}
          </section>
          <section className="panel">
            <header className="panel-header">
              <div>
                <h2>Daily expense breakdown</h2>
                <p>Expand a day to review expenses and refunds.</p>
              </div>
            </header>
            {datesWithSpending.length ? (
              datesWithSpending
                .slice()
                .reverse()
                .map((date) => {
                  const day = daily.get(date);
                  const serverDay = serverDays.get(date);
                  return (
                    <details
                      className="finance-day"
                      key={date}
                      open={authenticated ? expanded === date : undefined}
                      onToggle={
                        authenticated
                          ? (event) => {
                              const opened = event.currentTarget.open;
                              setExpanded((current) =>
                                opened
                                  ? date
                                  : current === date
                                    ? undefined
                                    : current,
                              );
                            }
                          : undefined
                      }
                    >
                      <summary>
                        <span>
                          {dayLabel(date)}{" "}
                          <small>
                            · {serverDay?.spendingRows ?? day?.rows.length ?? 0}{" "}
                            transactions
                          </small>
                        </span>
                        <strong>
                          {inr(serverDay?.expenses ?? day?.amount ?? 0)}
                        </strong>
                      </summary>
                      {authenticated ? (
                        expanded === date && (
                          <DayEntries
                            date={date}
                            scope={scope}
                            select={(row, related) =>
                              setRemoteDetail({ row, related })
                            }
                          />
                        )
                      ) : (
                        <TransactionList
                          rows={day?.rows ?? []}
                          onSelect={(row) => setDetail(row.id)}
                        />
                      )}
                    </details>
                  );
                })
            ) : (
              <p className="empty-text">
                No expense or refund activity in this scope.
              </p>
            )}
          </section>
          <section className="panel">
            <header className="panel-header">
              <div>
                <h2>Spending insights</h2>
                <p>Calculated from the selected period and scope.</p>
              </div>
            </header>
            <dl className="finance-facts">
              <div>
                <dt>Highest spending category</dt>
                <dd>
                  {highestCategory
                    ? highestCategory.name + " · " + inr(highestCategory.amount)
                    : "No net spending"}
                </dd>
              </div>
              <div>
                <dt>Largest expense</dt>
                <dd>
                  {highest
                    ? highest.merchant + " · " + inr(highest.amountInPaise)
                    : "No expenses"}
                </dd>
              </div>
              <div>
                <dt>Expense-free days</dt>
                <dd>
                  {days - expenseDays} of {days}
                </dd>
              </div>
              <div>
                <dt>Spending change</dt>
                <dd>
                  {changeLabel(
                    summary.expenses,
                    before.expenses,
                    priorCount > 0,
                  )}
                </dd>
              </div>
            </dl>
          </section>
        </>
      )}
      {opened && (
        <TransactionDetails
          row={opened}
          related={remoteDetail?.related}
          onClose={() => {
            setDetail(undefined);
            setRemoteDetail(undefined);
          }}
        />
      )}
      {add && (
        <Suspense fallback={<p role="status">Loading transaction form…</p>}>
          <TransactionForm
            request={{ mode: "new", date: valid ? range.to : undefined }}
            onClose={() => setAdd(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
