import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpRight,
  CalendarDays,
  CreditCard,
  FileUp,
  Landmark,
  PartyPopper,
  PiggyBank,
  Plus,
  Receipt,
  ShoppingBasket,
  Target,
  Wallet,
} from "lucide-react";
import { useAppSelector } from "@/app/store";
import { financeApi } from "@/app/finance-api";
import { apiError, workspaceApi } from "@/app/api";
import { useWorkspaceData } from "@/app/workspace-context";

import { MonthPicker } from "@/components/common/month-picker";
import { Button } from "@/components/ui/button";
import {
  transactionLabels,
  type AccountType,
} from "@/features/financial/model";
import { dayLabel, inr, monthLabel } from "@/utils/format";
import {
  budgetOverview,
  listOccurrences,
  loanObligations,
  loanOutstanding,
  reservedSavings,
  trackedWorth,
} from "@/features/financial/planning-calculations";
import { CashFlow, Sparkline, SpendingBreakdown } from "./charts";
import {
  indexById,
  dateOnly,
  monthRange,
  offsetPeriod,
  percentageChange,
  summarizeAccount,
  summarizeLedger,
  totalsByCategory,
  transactionCategory,
  withinRange,
} from "@/features/financial/calculations";
import {
  allocationFinancials,
  contributionIncome,
  eventFinancials,
  vendorFinancials,
} from "@/features/financial/event-calculations";
const TransactionForm = lazy(
  () => import("@/features/transactions/transaction-form"),
);

const metrics = [
  {
    key: "expenses",
    label: "Total expenses",
    icon: ArrowUpRight,
    color: "rose",
  },
  { key: "income", label: "Total income", icon: ArrowDownLeft, color: "mint" },
  {
    key: "surplus",
    label: "Income minus expenses",
    icon: Wallet,
    color: "blue",
  },
  { key: "event", label: "Event expenses", icon: PartyPopper, color: "violet" },
] as const;

const accountIcons: Record<AccountType, typeof Wallet> = {
  bank: Landmark,
  savings: PiggyBank,
  cash: Wallet,
  credit: CreditCard,
  wallet: Wallet,
  other: Wallet,
  loan: Landmark,
};
const transactionIcons = {
  expense: ShoppingBasket,
  income: ArrowDownLeft,
  refund: ArrowDownLeft,
  transfer: ArrowLeftRight,
};

function Progress({
  value,
  label,
  tone = "violet",
}: {
  value: number;
  label: string;
  tone?: string;
}) {
  return (
    <div
      className={"progress-track " + tone}
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.max(0, Math.min(value, 100))}
      aria-valuetext={value + "%"}
    >
      <span style={{ width: Math.max(0, Math.min(value, 100)) + "%" }} />
    </div>
  );
}

function PanelLink({
  to,
  children = "View all",
}: {
  to: string;
  children?: string;
}) {
  return (
    <Link className="text-button" to={to}>
      {children}
    </Link>
  );
}

export function Dashboard() {
  const month = useAppSelector((state) => state.workspace.month);
  const data = useAppSelector((state) => state.financial.data);
  const { transactions: ledger, categories, accounts } = data;
  const authenticated = Boolean(useWorkspaceData());
  const identity = workspaceApi.useSessionQuery(undefined, {
    skip: !authenticated,
  });
  const official = financeApi.useDashboardQuery(month, {
    skip: !authenticated,
  });
  const view = official.currentData?.data;
  const [transactionOpen, setTransactionOpen] = useState(false);
  const index = indexById(view ? [...view.recent, ...view.related] : ledger);
  const categoryIndex = indexById(categories);
  const entries = withinRange(ledger, monthRange(month));
  const contributions = view?.contributions ?? contributionIncome(entries);
  const summary = view?.summary ?? summarizeLedger(entries, index);
  const previous =
    view?.trend.at(-2) ??
    summarizeLedger(
      withinRange(ledger, monthRange(offsetPeriod(month, -1))),
      index,
    );
  const history = Array.from({ length: 6 }, (_, position) => {
    const period = offsetPeriod(month, position - 5);
    return {
      month: period,
      label: monthLabel(period, "MMM"),
      ...(view?.trend[position] ??
        summarizeLedger(withinRange(ledger, monthRange(period)), index)),
    };
  });
  const monthlyBudget = view?.budget ?? budgetOverview(data, month);
  const budget = monthlyBudget.budget?.amount ?? 0;
  const budgetPercent = budget
    ? Math.round((summary.regular / budget) * 100)
    : 0;
  const warnAt =
    monthlyBudget.budget?.warning ?? data.planning.preferences.budgetWarning;
  const budgetRows = monthlyBudget.rows
    .map(({ allocation, label, actual }) => ({
      name: label,
      amount: actual,
      limit: allocation.amount,
      percent: allocation.amount
        ? Math.round((actual * 100) / allocation.amount)
        : 0,
    }))
    .sort((a, b) => b.percent - a.percent);
  const [showBudgets, setShowBudgets] = useState(false);
  const paymentsMonth = offsetPeriod(month, 1);
  const upcoming = (
    view?.obligations.recurring ??
    listOccurrences(data, monthRange(paymentsMonth), dateOnly(new Date()))
  ).filter(({ status }) => status !== "Paid" && status !== "Skipped");
  const upcomingLoans =
    view?.obligations.loans ??
    loanObligations(data, monthRange(paymentsMonth), dateOnly(new Date()));
  const asOf = monthRange(month).to;
  const outstanding =
    view?.outstanding ??
    data.planning.loans.reduce(
      (sum, loan) => sum + loanOutstanding(data, loan, asOf),
      0,
    );
  const vendorPayments = data.vendors
    .filter(({ due }) => due.startsWith(paymentsMonth + "-"))
    .map((vendor) => ({
      vendor,
      event: data.events.find(({ id }) => id === vendor.eventId),
      pending:
        view?.vendors.find(({ id }) => id === vendor.id)?.pending ??
        vendorFinancials(vendor, ledger, index).pending,
    }))
    .filter(
      ({ event, pending }) =>
        event && !event.archived && event.status !== "Cancelled" && pending > 0,
    );
  const activeEvents = data.events.filter(
    ({ status, archived }) => status === "In progress" && !archived,
  );
  const goalPreviews = data.planning.goals
    .filter(({ status }) => status === "Active")
    .slice(0, 3);
  const recent = (
    view?.recent ??
    [...entries].sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    )
  ).slice(0, 6);
  if (authenticated && !view)
    return (
      <section className="panel finance-storage">
        {official.isError ? (
          <p role="alert">
            {apiError(official.error).message}{" "}
            <Button onClick={() => void official.refetch()}>Retry</Button>
          </p>
        ) : (
          <p role="status">Loading dashboard…</p>
        )}
      </section>
    );

  return (
    <div className="dashboard">
      <section className="welcome">
        <div className="welcome-content">
          <div className="period-label">
            <span /> {monthLabel(month).toUpperCase()} OVERVIEW
          </div>
          <h1>
            Welcome back,{" "}
            <em>
              {authenticated
                ? (identity.currentData?.user.name.split(" ")[0] ?? "") + "."
                : "MD."}
            </em>
          </h1>
          <p>Here’s where your money stands this month.</p>
          {contributions > 0 && (
            <p>{inr(contributions)} of income came from event contributions.</p>
          )}
          <div className="welcome-actions">
            <Button
              variant="primary"
              onClick={() => {
                setTransactionOpen(true);
              }}
            >
              <Plus size={17} /> Add transaction
            </Button>
            <Button asChild>
              <Link to="/import">
                <FileUp size={16} /> Import statement
              </Link>
            </Button>
            <Button asChild>
              <Link to="/events?create=1">
                <CalendarDays size={16} /> Create event
              </Link>
            </Button>
          </div>
        </div>
        <div className="welcome-month">
          <MonthPicker />
        </div>
        <svg
          className="hero-lines"
          viewBox="0 0 580 220"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="hero-stroke">
              <stop stopColor="#7664be" stopOpacity="0" />
              <stop offset="1" stopColor="#aa94ff" stopOpacity=".75" />
            </linearGradient>
          </defs>
          {Array.from({ length: 12 }, (_, i) => (
            <path
              key={i}
              d={
                "M0 " +
                (224 - i * 4) +
                " C128 " +
                (222 - i * 6) +
                " 194 " +
                (120 - i * 5) +
                " 321 " +
                (147 - i * 6) +
                " S472 " +
                (155 - i * 9) +
                " 580 " +
                (90 - i * 9)
              }
              stroke="url(#hero-stroke)"
            />
          ))}
        </svg>
      </section>

      <div className="metric-grid">
        {metrics.map(({ key, label, icon: Icon, color }) => {
          const change = percentageChange(summary[key], previous[key]);
          const good =
            change === null || change === 0
              ? null
              : key === "expenses" || key === "event"
                ? change < 0
                : change > 0;
          const Trend = (change ?? 0) < 0 ? ArrowDown : ArrowUp;
          return (
            <article className={"panel metric " + color} key={key}>
              <header>
                <span className="metric-icon">
                  <Icon size={18} strokeWidth={2} />
                </span>
                <h2>{label}</h2>
              </header>
              <div className="metric-value">{inr(summary[key])}</div>
              <div className="metric-foot">
                {change === null ? (
                  <span className="metric-note">No prior comparison</span>
                ) : (
                  <>
                    <span
                      className={
                        "trend " +
                        (good === null ? "" : good ? "positive" : "negative")
                      }
                    >
                      {change !== 0 && <Trend size={12} aria-hidden="true" />}
                      <span>
                        {change > 0 ? "+" : ""}
                        {change.toFixed(1)}%
                      </span>
                    </span>
                    <span className="metric-note">vs last month</span>
                  </>
                )}
              </div>
              <Sparkline
                id={"spark-" + key}
                values={history.map((point) => point[key])}
                color="var(--metric-tone)"
              />
            </article>
          );
        })}
      </div>

      <div className="charts-grid">
        <CashFlow data={history} month={month} />
        <SpendingBreakdown
          totalsForScope={(scope) =>
            (
              view?.spending[scope] ??
              [...totalsByCategory(entries, index, scope)].map(
                ([id, value]) => ({ id, ...value }),
              )
            )
              .flatMap(({ id, amount }) => {
                const category = categoryIndex.get(id);
                return category && amount !== 0
                  ? [{ name: category.name, amount, color: category.color }]
                  : [];
              })
              .sort((a, b) => b.amount - a.amount)
          }
        />
      </div>

      <div className="activity-grid">
        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Monthly budget</h2>
              <p>Regular expenses</p>
            </div>
            <PanelLink to="/budgets" />
          </header>
          {!monthlyBudget.budget ? (
            <p className="empty-text">
              No budget defined for {monthLabel(month)}.{" "}
              <Link className="text-button" to="/budgets">
                Create a budget
              </Link>
            </p>
          ) : (
            <>
              <div className="budget-summary">
                <div>
                  <strong>{inr(summary.regular)}</strong>
                  <small> of {inr(budget)}</small>
                </div>
                <span className="pill">
                  {budget ? budgetPercent + "% used" : monthlyBudget.status}
                </span>
              </div>
              <Progress
                value={budgetPercent}
                label="Monthly budget used"
                tone={summary.regular > budget ? "rose" : "violet"}
              />
              <p
                className={
                  "budget-balance " +
                  (summary.regular > budget ? "negative" : "positive")
                }
              >
                {inr(Math.abs(budget - summary.regular))}{" "}
                {summary.regular > budget ? "over budget" : "remaining"}
              </p>
              <div className="budget-rows">
                {(showBudgets ? budgetRows : budgetRows.slice(0, 3)).map(
                  ({ name, amount, limit, percent }) => (
                    <div className="budget-row" key={name}>
                      <div>
                        <span>{name}</span>
                        <small
                          className={
                            amount > limit
                              ? "negative"
                              : percent >= warnAt
                                ? "warning"
                                : ""
                          }
                        >
                          {amount > limit
                            ? "Over · "
                            : percent >= warnAt
                              ? "Near limit · "
                              : ""}
                          {inr(amount)} / {inr(limit)}
                        </small>
                      </div>
                      <Progress
                        label={name + " budget used"}
                        value={percent}
                        tone={
                          amount > limit
                            ? "rose"
                            : percent >= warnAt
                              ? "amber"
                              : "mint"
                        }
                      />
                    </div>
                  ),
                )}
                {budgetRows.length > 3 && (
                  <button
                    className="text-button"
                    type="button"
                    aria-expanded={showBudgets}
                    onClick={() => setShowBudgets(!showBudgets)}
                  >
                    {showBudgets
                      ? "Show fewer categories"
                      : "Show budget categories"}
                  </button>
                )}
              </div>
            </>
          )}
        </section>

        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Upcoming payments</h2>
              <p>{monthLabel(paymentsMonth)}</p>
            </div>
            <PanelLink to="/recurring" />
          </header>
          <ul className="entry-list">
            {upcoming.map(({ item, occurrence, status }) => {
              return (
                <li key={occurrence.id}>
                  <span className="list-icon violet">
                    <CalendarDays size={16} />
                  </span>
                  <div className="list-main">
                    <strong>{item.name}</strong>
                    <small>{dayLabel(occurrence.due)}</small>
                  </div>
                  <div className="list-end">
                    <strong>{inr(item.amount)}</strong>
                    <small className={status === "Upcoming" ? "" : "warning"}>
                      {status}
                    </small>
                  </div>
                </li>
              );
            })}
            {upcomingLoans.map(({ loan, date, status }) => (
              <li key={loan.id + date}>
                <span className="list-icon violet">
                  <Landmark size={16} />
                </span>
                <div className="list-main">
                  <Link className="text-button" to={"/loans/" + loan.id}>
                    {loan.name}
                  </Link>
                  <small>Loan EMI · {dayLabel(date)}</small>
                </div>
                <div className="list-end">
                  <strong>{inr(loan.emi)}</strong>
                  <small>{status}</small>
                </div>
              </li>
            ))}
            {vendorPayments.map(({ vendor, event, pending }) => (
              <li key={vendor.id}>
                <span className="list-icon violet">
                  <PartyPopper size={16} />
                </span>
                <div className="list-main">
                  <Link
                    to={"/events/" + vendor.eventId}
                    className="text-button"
                  >
                    {vendor.name}
                  </Link>
                  <small>
                    {event?.name} · {dayLabel(vendor.due)}
                  </small>
                </div>
                <div className="list-end">
                  <strong>{inr(pending)}</strong>
                  <small>Vendor pending</small>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Recent activity</h2>
              <p>Latest transactions</p>
            </div>
            <PanelLink to={"/transactions?month=" + month} />
          </header>
          {recent.length ? (
            <ul className="entry-list">
              {recent.map((entry) => {
                const Icon = transactionIcons[entry.type];
                const incoming =
                  entry.type === "income" || entry.type === "refund";
                return (
                  <li key={entry.id}>
                    <span
                      className={"list-icon " + (incoming ? "mint" : "blue")}
                    >
                      <Icon size={16} />
                    </span>
                    <div className="list-main">
                      <strong title={entry.merchant}>{entry.merchant}</strong>
                      <small>
                        {categoryIndex.get(
                          transactionCategory(entry, index)?.categoryId ?? "",
                        )?.name ?? transactionLabels[entry.type]}{" "}
                        · {dayLabel(entry.date)}
                      </small>
                    </div>
                    <div className="list-end">
                      <strong className={incoming ? "positive" : ""}>
                        {incoming ? "+" : entry.type === "expense" ? "−" : ""}
                        {inr(entry.amountInPaise)}
                      </strong>
                      <small>
                        {entry.source === "statement_import" ? "Imported " : ""}
                        {transactionLabels[entry.type]}
                      </small>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="empty-text">
              No transactions for the selected month.
            </p>
          )}
        </section>
      </div>

      <div className="secondary-heading">
        <h2>Beyond this month</h2>
      </div>
      <div className="activity-grid">
        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Active events</h2>
              <p>Lifetime spending and selected month</p>
            </div>
            <PanelLink to="/events" />
          </header>
          {activeEvents.length === 0 && (
            <p className="empty-text">No events in progress.</p>
          )}
          {activeEvents.map(({ id, name, budget }) => {
            const { spent, monthly, allocated, allocatedActual } =
              view?.events.find((event) => event.id === id) ??
              (() => {
                const finance = eventFinancials(data, id);
                const allocations = data.allocations.filter(
                  (item) => item.eventId === id && !item.archived,
                );
                return {
                  spent: finance.netSpent,
                  monthly: eventFinancials(data, id, monthRange(month))
                    .netSpent,
                  allocated: allocations.reduce(
                    (sum, item) => sum + item.amount,
                    0,
                  ),
                  allocatedActual: [
                    ...allocationFinancials(
                      allocations,
                      finance.rows,
                      index,
                    ).values(),
                  ].reduce((sum, item) => sum + item.amount, 0),
                };
              })();
            return (
              <div className="goal" key={id}>
                <div className="goal-title">
                  <span className="list-icon violet">
                    <PartyPopper size={16} />
                  </span>
                  <Link to={"/events/" + id} className="text-button">
                    {name}
                  </Link>
                </div>
                <p>
                  {inr(spent)} lifetime net spending
                  {budget === null ? "" : " of " + inr(budget)}
                </p>
                {budget !== null && budget > 0 && (
                  <Progress
                    label={name + " budget used"}
                    value={Math.round((spent / budget) * 100)}
                    tone={spent > budget ? "rose" : "violet"}
                  />
                )}
                <small>
                  {monthLabel(month)} · {inr(monthly)} net spending
                  {budget === null ? " · No budget set" : ""}
                </small>
                {allocated > 0 && (
                  <small>
                    {inr(allocatedActual)} spent across {inr(allocated)} in
                    category allocations
                  </small>
                )}
              </div>
            );
          })}
        </section>
        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Savings goals</h2>
              <p>Funds reserved from tracked accounts</p>
            </div>
            <PanelLink to="/goals" />
          </header>
          {!goalPreviews.length && (
            <p className="empty-text">
              Your active savings goals will appear here.
            </p>
          )}
          {goalPreviews.map(({ id, name, amount }) => {
            const saved = reservedSavings(data, { goalId: id });
            return (
              <div className="goal" key={id}>
                <div className="goal-title">
                  <Target size={16} />
                  <strong>{name}</strong>
                </div>
                <p>
                  {inr(saved)} saved of {inr(amount)}
                </p>
                <Progress
                  label={name + " funded"}
                  value={Math.round((saved / amount) * 100)}
                  tone="mint"
                />
              </div>
            );
          })}
        </section>
        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>Accounts</h2>
              <p>Current ledger balances</p>
            </div>
            <PanelLink to="/accounts" />
          </header>
          <ul className="entry-list accounts-list">
            {accounts
              .filter(({ archived, type }) => !archived && type !== "loan")
              .map((account) => {
                const Icon = accountIcons[account.type];
                const balance =
                  view?.accounts.find((row) => row.id === account.id) ??
                  summarizeAccount(account, ledger);
                return (
                  <li key={account.id}>
                    <span className="list-icon blue">
                      <Icon size={16} />
                    </span>
                    <div className="list-main">
                      <strong>{account.name}</strong>
                      {account.type === "credit" && <small>Outstanding</small>}
                    </div>
                    <div
                      className={
                        "list-end " +
                        (account.type === "credit" ? "negative" : "")
                      }
                    >
                      <strong>
                        {inr(
                          account.type === "credit"
                            ? balance.outstanding
                            : balance.position,
                        )}
                      </strong>
                    </div>
                  </li>
                );
              })}
          </ul>
          <div className="goal">
            <div className="finance-inline">
              <Link className="text-button finance-grow" to="/loans">
                Loan principal at month end
              </Link>
              <strong>{inr(outstanding)}</strong>
            </div>
            <div className="finance-inline">
              <Link
                className="text-button finance-grow"
                to="/reports?report=net-worth"
              >
                Tracked net worth at month end
              </Link>
              <strong>{inr(trackedWorth(data, asOf).net)}</strong>
            </div>
          </div>
        </section>
      </div>
      <footer className="dashboard-footer">
        <Receipt size={14} /> MD FinTrack ·{" "}
        {authenticated ? "Your workspace" : "Demo data"}
      </footer>
      {transactionOpen && (
        <Suspense
          fallback={
            <div className="toast" role="status">
              Loading transaction form…
            </div>
          }
        >
          <TransactionForm
            request={{ mode: "new" }}
            onClose={() => setTransactionOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
