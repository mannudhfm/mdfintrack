import { lazy, Suspense, useState, type KeyboardEvent } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  Tooltip,
} from "recharts";
import { useAppSelector, useFinancialCommand } from "@/app/store";
import {
  ConfirmAction,
  EmptyState,
  FinanceDialog,
  FinanceIcon,
  PageHeader,
  SummaryCards,
  TransactionList,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import { SpendingBreakdown } from "@/features/dashboard/charts";
import {
  expenseAmount,
  indexById,
  monthRange,
  totalsByCategory,
} from "@/features/financial/calculations";
import {
  acceptsNewEventEntries,
  allocationFinancials,
  eventFinancials,
  vendorFinancials,
} from "@/features/financial/event-calculations";
import type {
  EventAllocation,
  EventRecord,
  Transaction,
} from "@/features/financial/model";
import { TransactionDetails } from "@/features/transactions/transaction-details";
import { EventTransactions } from "@/features/transactions/transactions-page";
import { dayLabel, inr, monthLabel } from "@/utils/format";
import { AllocationForm, EventForm } from "./event-forms";
import { budgetAmount, utilization } from "./event-utils";
import { ContributionsTab, VendorsTab } from "./event-participants";

const TransactionForm = lazy(
  () => import("@/features/transactions/transaction-form"),
);
const tabs = [
  "Overview",
  "Expenses",
  "Budget",
  "Vendors",
  "Contributions",
] as const;

function BudgetSection({
  event,
  compact,
  onSelect,
}: {
  event: EventRecord;
  compact?: boolean;
  onSelect: (row: Transaction) => void;
}) {
  const data = useAppSelector((state) => state.financial.data);
  const run = useFinancialCommand();
  const [form, setForm] = useState<"new" | EventAllocation>();
  const [remove, setRemove] = useState<EventAllocation>();
  const [inspect, setInspect] = useState<EventAllocation>();
  const allocations = data.allocations.filter(
    ({ eventId, archived }) => eventId === event.id && !archived,
  );
  const allocated = allocations.reduce((sum, { amount }) => sum + amount, 0);
  const results = allocationFinancials(
    allocations,
    eventFinancials(data, event.id).rows,
    indexById(data.transactions),
  );
  return (
    <section className="panel event-section">
      <div className="panel-header">
        <div>
          <h2>Category budget allocations</h2>
          <p>
            {inr(allocated)} allocated
            {event.budget !== null ? " of " + inr(event.budget) : ""}
          </p>
        </div>
        {!compact && acceptsNewEventEntries(event) && (
          <Button onClick={() => setForm("new")}>Add allocation</Button>
        )}
      </div>
      {event.budget !== null && allocated > event.budget && (
        <p className="warning">
          Allocations exceed the event budget by {inr(allocated - event.budget)}
          .
        </p>
      )}
      {allocations.length ? (
        allocations.map((allocation) => {
          const amount = results.get(allocation.id)?.amount ?? 0;
          return (
            <div className="event-data-row" key={allocation.id}>
              <div className="finance-grow">
                <strong>{allocation.label}</strong>
                <small>
                  {inr(amount)} spent · {inr(allocation.amount)} planned
                </small>
              </div>
              <div>
                <strong
                  className={amount > allocation.amount ? "negative" : ""}
                >
                  {inr(allocation.amount - amount)}
                </strong>
                <small>
                  {amount > allocation.amount
                    ? "Negative remaining · overspent"
                    : "Remaining"}{" "}
                  · {utilization(amount, allocation.amount)}
                </small>
              </div>
              {!compact && (
                <div className="finance-actions">
                  <Button onClick={() => setInspect(allocation)}>
                    Transactions
                  </Button>
                  <Button onClick={() => setForm(allocation)}>Edit</Button>
                  <Button variant="ghost" onClick={() => setRemove(allocation)}>
                    Remove
                  </Button>
                </div>
              )}
            </div>
          );
        })
      ) : (
        <p className="empty-text">No category allocations yet.</p>
      )}
      {form && (
        <AllocationForm
          event={event}
          current={form === "new" ? undefined : form}
          onClose={() => setForm(undefined)}
        />
      )}
      {inspect && (
        <FinanceDialog
          title={inspect.label + " transactions"}
          description="Expenses and refunds contributing to this allocation."
          onClose={() => setInspect(undefined)}
        >
          <TransactionList
            rows={results.get(inspect.id)?.rows ?? []}
            onSelect={(row) => {
              setInspect(undefined);
              onSelect(row);
            }}
          />
        </FinanceDialog>
      )}
      {remove && (
        <ConfirmAction
          title={"Remove " + remove.label + " allocation?"}
          description="Linked transactions stay in the event and ledger."
          label="Remove allocation"
          onClose={() => setRemove(undefined)}
          onConfirm={async () => {
            if (
              !(await run({
                kind: "save-allocation",
                allocation: { ...remove, archived: true },
              }))
            )
              setRemove(undefined);
          }}
        />
      )}
    </section>
  );
}

export function EventDetailsPage() {
  const data = useAppSelector((state) => state.financial.data);
  const month = useAppSelector((state) => state.workspace.month);
  const { eventId } = useParams();
  const [tab, setTab] = useState<(typeof tabs)[number]>("Overview");
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Transaction>();
  const event = data.events.find(({ id }) => id === eventId);
  if (!event)
    return (
      <div className="panel">
        <EmptyState
          title="Event not found"
          description="Choose an event from your workspace."
        >
          <Button asChild>
            <Link to="/events">View events</Link>
          </Button>
        </EmptyState>
      </div>
    );
  const finance = eventFinancials(data, event.id);
  const monthFinance = eventFinancials(data, event.id, monthRange(month));
  const transactionIndex = indexById(data.transactions);
  const categoryIndex = indexById(data.categories);
  const spending = [...totalsByCategory(finance.rows, transactionIndex)]
    .flatMap(([id, { amount }]) => {
      const category = categoryIndex.get(id);
      return category && amount
        ? [{ name: category.name, color: category.color, amount }]
        : [];
    })
    .sort((a, b) => b.amount - a.amount);
  const dates = new Map<string, number>();
  for (const row of finance.rows)
    if (expenseAmount(row))
      dates.set(row.date, (dates.get(row.date) ?? 0) + expenseAmount(row));
  const timeline = [...dates]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, amount]) => ({ date, amount }));
  const recent = [...finance.rows]
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    )
    .slice(0, 5);
  const pending = data.vendors
    .filter(({ eventId }) => eventId === event.id)
    .map((vendor) => ({
      vendor,
      finance: vendorFinancials(vendor, finance.rows, transactionIndex),
    }))
    .filter(({ finance }) => finance.pending > 0);
  function handleTabs(e: KeyboardEvent<HTMLButtonElement>, position: number) {
    const next =
      e.key === "ArrowRight"
        ? (position + 1) % tabs.length
        : e.key === "ArrowLeft"
          ? (position + tabs.length - 1) % tabs.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    setTab(tabs[next]);
    document.getElementById("event-tab-" + next)?.focus();
  }
  return (
    <div className="finance-page">
      <nav aria-label="Event breadcrumb">
        <Link to="/events" className="event-breadcrumb">
          <ArrowLeft size={14} /> Events &amp; Functions
        </Link>
      </nav>
      <div className="finance-inline">
        <FinanceIcon icon={event.icon} color={event.color} />
        <span className="finance-tag">
          {event.archived ? "Archived" : event.status}
        </span>
        <span className="empty-text">
          {event.type} · {dayLabel(event.start)} – {dayLabel(event.end)}
          {event.location ? " · " + event.location : ""}
        </span>
      </div>
      <PageHeader
        title={event.name}
        description={event.description || "Event finances and activity"}
      >
        <Button onClick={() => setEditing(true)}>Edit event</Button>
        {acceptsNewEventEntries(event) && (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={17} /> Add expense
          </Button>
        )}
      </PageHeader>
      {event.notes && <p className="empty-text">{event.notes}</p>}
      <SummaryCards
        items={[
          { label: "Planned budget", value: budgetAmount(event.budget) },
          { label: "Lifetime net spending", value: inr(finance.netSpent) },
          {
            label: monthLabel(month) + " event spending",
            value: inr(monthFinance.netSpent),
          },
          {
            label: "Remaining budget",
            value:
              event.budget === null
                ? "—"
                : inr(event.budget - finance.netSpent),
          },
          {
            label: "Budget utilization",
            value: utilization(finance.netSpent, event.budget),
          },
          { label: "Unpaid vendor commitments", value: inr(finance.pending) },
          {
            label: "Received contributions",
            value: inr(finance.received),
            tone: "positive",
          },
          { label: "Net event cost to date", value: inr(finance.netCost) },
          {
            label: "Projected funding requirement",
            value: inr(finance.projectedFunding),
          },
        ]}
      />
      <div
        className="segments phase3-tabs"
        role="tablist"
        aria-label="Event workspace"
      >
        {tabs.map((item, position) => (
          <button
            key={item}
            type="button"
            role="tab"
            id={"event-tab-" + position}
            aria-controls={"event-panel-" + position}
            aria-selected={tab === item}
            tabIndex={tab === item ? 0 : -1}
            onClick={() => setTab(item)}
            onKeyDown={(e) => handleTabs(e, position)}
          >
            {item}
          </button>
        ))}
      </div>
      {tabs.map((item, position) => (
        <section
          className="finance-page"
          key={item}
          role="tabpanel"
          id={"event-panel-" + position}
          aria-labelledby={"event-tab-" + position}
          hidden={item !== tab}
        >
          {item === tab && (
            <>
              {tab === "Overview" && (
                <>
                  <div className="finance-analysis-grid">
                    <SpendingBreakdown
                      fixedScope="event"
                      totalsForScope={() => spending}
                    />
                    <section className="panel">
                      <div className="panel-header">
                        <div>
                          <h2>Spending timeline</h2>
                          <p>Net expenses and refunds by posting date</p>
                        </div>
                      </div>
                      {timeline.length ? (
                        <div className="finance-chart">
                          <ResponsiveContainer
                            minWidth={0}
                            width="100%"
                            height="100%"
                          >
                            <BarChart accessibilityLayer data={timeline}>
                              <CartesianGrid
                                vertical={false}
                                stroke="var(--border)"
                              />
                              <XAxis
                                dataKey="date"
                                tickFormatter={(date) =>
                                  dayLabel(date).slice(0, 6)
                                }
                                tick={{ fill: "var(--muted)", fontSize: 11 }}
                              />
                              <Tooltip
                                labelFormatter={(date) =>
                                  dayLabel(String(date))
                                }
                                formatter={(amount) =>
                                  typeof amount === "number" ? inr(amount) : "—"
                                }
                                contentStyle={{
                                  background: "var(--surface-raised)",
                                  borderColor: "var(--border)",
                                }}
                              />
                              <Bar
                                dataKey="amount"
                                name="Net spending"
                                fill="var(--chart-income)"
                                isAnimationActive={false}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      ) : (
                        <p className="empty-text">
                          Add the first expense to see a timeline.
                        </p>
                      )}
                    </section>
                  </div>
                  <BudgetSection event={event} compact onSelect={setSelected} />
                  <div className="finance-analysis-grid">
                    <section className="panel">
                      <div className="panel-header">
                        <h2>Recent event transactions</h2>
                      </div>
                      <TransactionList rows={recent} onSelect={setSelected} />
                    </section>
                    <section className="panel event-section">
                      <div className="panel-header">
                        <h2>Pending vendor payments</h2>
                      </div>
                      {pending.length ? (
                        pending.map(({ vendor, finance }) => (
                          <div className="event-data-row" key={vendor.id}>
                            <span>
                              {vendor.name} · {dayLabel(vendor.due)}
                            </span>
                            <strong>{inr(finance.pending)}</strong>
                          </div>
                        ))
                      ) : (
                        <p className="empty-text">
                          No outstanding commitments.
                        </p>
                      )}
                      <h2>Contribution summary</h2>
                      <p className="empty-text">
                        {inr(finance.received)} received. Gross expenses before
                        refunds: {inr(finance.gross)}.
                      </p>
                    </section>
                  </div>
                </>
              )}
              {tab === "Expenses" && <EventTransactions event={event} />}
              {tab === "Budget" && (
                <BudgetSection event={event} onSelect={setSelected} />
              )}
              {tab === "Vendors" && <VendorsTab event={event} />}
              {tab === "Contributions" && <ContributionsTab event={event} />}
            </>
          )}
        </section>
      ))}
      {editing && (
        <EventForm current={event} onClose={() => setEditing(false)} />
      )}
      {selected && (
        <TransactionDetails
          row={selected}
          onClose={() => setSelected(undefined)}
        />
      )}
      {adding && (
        <Suspense fallback={<p role="status">Loading transaction form…</p>}>
          <TransactionForm
            request={{ mode: "new", eventId: event.id }}
            onClose={() => setAdding(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
