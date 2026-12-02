import { lazy, Suspense, useState } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { addDays, parseISO } from "date-fns";
import { useAppSelector } from "@/app/store";
import {
  request,
  pathPart,
  transactionPayload,
  usePlanningCommit,
} from "@/app/financial-actions";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  EmptyState,
  PageHeader,
  SummaryCards,
} from "@/components/common/finance-ui";
import {
  dateOnly,
  indexById,
  monthRange,
} from "@/features/financial/calculations";
import {
  annualCommitment,
  listOccurrences,
  loanObligations,
} from "@/features/financial/planning-calculations";
import {
  frequencies,
  paymentMethods,
  planStatuses,
  recurringSchema,
  type RecurringItem,
  type RecurringOccurrence,
} from "@/features/financial/model";
import { dayLabel, inr } from "@/utils/format";
import { loanLinkFor } from "@/features/financial/planning-integrity";
import { checked, field, paise } from "./helpers";
import { PlanningForm, PlanningMonth } from "./planning-ui";
import {
  saveRecurring,
  updateOccurrence,
  type OccurrenceAction,
} from "./recurring-commands";
const TransactionForm = lazy(
  () => import("@/features/transactions/transaction-form"),
);
const views = ["Upcoming", "Calendar", "Payment history"] as const;

export function RecurringPage() {
  const data = useAppSelector((s) => s.financial.data),
    month = useAppSelector((s) => s.workspace.month),
    save = usePlanningCommit();
  const [view, setView] = useState<(typeof views)[number]>("Upcoming");
  const [editor, setEditor] = useState<RecurringItem | "new">();
  const [category, setCategory] = useState("");
  const [action, setAction] = useState<{
    mode: "pay" | "link" | "move";
    row: RecurringOccurrence;
    item: RecurringItem;
  }>();
  const [error, setError] = useState("");
  const today = dateOnly(new Date()),
    range = monthRange(month);
  const days = (offset: number) => dateOnly(addDays(parseISO(today), offset));
  const upcoming = listOccurrences(
    data,
    { from: days(-90), to: days(45) },
    today,
  ).filter(({ status }) => status !== "Paid" && status !== "Skipped");
  const calendar = listOccurrences(data, range, today);
  const scheduledLoans = loanObligations(
    data,
    view === "Upcoming" ? { from: days(-90), to: days(45) } : range,
    today,
  );
  const items = data.planning.recurring,
    active = items.filter(({ status }) => status === "Active");
  const transactions = indexById(data.transactions);
  const recurringItems = indexById(items);
  const paid = data.planning.occurrences.flatMap((occurrence) => {
    const payment = transactions.get(occurrence.transactionId ?? "");
    const item = recurringItems.get(occurrence.itemId);
    return payment && item && payment.date.startsWith(month + "-")
      ? [{ occurrence, item, status: "Paid" as const }]
      : [];
  });
  const annual = active.reduce((sum, item) => sum + annualCommitment(item), 0);
  const current = editor && editor !== "new" ? editor : undefined;
  const displayed =
    view === "Upcoming"
      ? upcoming
      : view === "Payment history"
        ? [...paid, ...calendar.filter(({ status }) => status === "Skipped")]
        : calendar;
  const accounts = data.accounts.filter(
    ({ type, archived }) => type !== "loan" && !archived,
  );
  const close = () => setAction(undefined);
  function commit(
    row: RecurringOccurrence,
    operation: OccurrenceAction,
    revision?: number,
  ) {
    const { type } = operation;
    const posting =
      type === "record" ? transactionPayload(operation.transaction) : undefined;
    const { type: postedType, ...payment } = posting ?? {};
    void postedType;
    const body =
      type === "record"
        ? { action: type, payment }
        : type === "link"
          ? { action: type, transactionId: operation.transactionId }
          : type === "reschedule"
            ? { action: type, due: operation.due }
            : { action: type };
    return save(
      request(
        "recurring/" + pathPart(row.itemId) + "/occurrences/" + row.scheduled,
        "POST",
        body,
      ),
      (state) => updateOccurrence(state, row, operation),
      revision,
    );
  }
  const direct = async (
    row: RecurringOccurrence,
    operation: OccurrenceAction,
  ) => setError((await commit(row, operation)) ?? "");
  const links = action
    ? data.transactions.filter(
        (row) =>
          row.type === "expense" &&
          !row.eventId &&
          !loanLinkFor(data, row) &&
          row.categoryId === action.item.categoryId &&
          (!action.item.subcategoryId ||
            row.subcategoryId === action.item.subcategoryId) &&
          !data.planning.occurrences.some(
            ({ transactionId }) => transactionId === row.id,
          ),
      )
    : [];

  return (
    <div className="finance-page">
      <PageHeader
        title="Recurring Expenses"
        description="Track subscriptions and upcoming bills, then post or match each payment when it clears."
      >
        <Button
          variant="primary"
          onClick={() => {
            setCategory("");
            setEditor("new");
          }}
        >
          Add recurring item
        </Button>
      </PageHeader>
      <section className="panel event-section">
        <PlanningMonth />
        <p className="empty-text">
          The calendar and payment history follow the selected month. Upcoming
          shows the next 45 days and overdue bills from the past 90 days.
        </p>
      </section>
      <SummaryCards
        items={[
          { label: "Estimated monthly", value: inr(Math.round(annual / 12)) },
          { label: "Estimated annual", value: inr(annual) },
          {
            label: "Upcoming commitments",
            value: inr(
              upcoming
                .filter(({ status }) => status !== "Overdue")
                .reduce((sum, { item }) => sum + item.amount, 0),
            ),
          },
          {
            label: "Overdue occurrences",
            value: upcoming.filter(({ status }) => status === "Overdue").length,
          },
          { label: "Paid this month", value: paid.length },
          {
            label: "Active subscriptions",
            value: active.filter(({ subscription }) => subscription).length,
          },
        ]}
      />
      <div className="segments phase3-tabs" aria-label="Recurring views">
        {views.map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={view === item}
            onClick={() => setView(item)}
          >
            {item}
          </button>
        ))}
      </div>
      <section className="panel event-section">
        <h2>{view}</h2>
        {view === "Calendar" && (
          <div className="period-calendar" aria-label="Monthly calendar">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
              <strong key={day}>{day}</strong>
            ))}
            {Array.from({ length: parseISO(range.from).getDay() }, (_, i) => (
              <span aria-hidden="true" key={"blank-" + i} />
            ))}
            {Array.from({ length: Number(range.to.slice(-2)) }, (_, i) => {
              const date = month + "-" + String(i + 1).padStart(2, "0"),
                count = calendar.filter(
                  ({ occurrence }) => occurrence.due === date,
                ).length;
              return (
                <time
                  dateTime={date}
                  key={date}
                  data-obligations={Boolean(count)}
                  aria-label={
                    dayLabel(date) + (count ? ", " + count + " bills" : "")
                  }
                >
                  {i + 1}
                  {count > 0 && <small>{count}</small>}
                </time>
              );
            })}
          </div>
        )}
        {displayed.length ? (
          displayed.map(({ occurrence, item, status }) => {
            const tx = data.transactions.find(
              ({ id }) => id === occurrence.transactionId,
            );
            const remind =
              data.planning.preferences.reminders.recurring &&
              status === "Upcoming" &&
              occurrence.due <= days(item.reminderDays);
            return (
              <article className="event-data-row" key={occurrence.id}>
                <div className="finance-grow">
                  <strong>{item.name}</strong>
                  <small>
                    {dayLabel(occurrence.due)} · {status}
                    {remind ? " · Reminder" : ""}
                    {item.variable ? " · Variable amount" : ""}
                    {tx ? " · Paid " + dayLabel(tx.date) : ""}
                  </small>
                </div>
                <strong>{inr(tx?.amountInPaise ?? item.amount)}</strong>
                <div className="finance-actions">
                  {status === "Paid" ? (
                    <Button
                      variant="ghost"
                      onClick={() => direct(occurrence, { type: "unlink" })}
                    >
                      Unlink payment
                    </Button>
                  ) : status === "Skipped" ? (
                    <Button
                      onClick={() => direct(occurrence, { type: "reopen" })}
                    >
                      Reopen
                    </Button>
                  ) : (
                    <>
                      <Button
                        onClick={() =>
                          setAction({ mode: "pay", row: occurrence, item })
                        }
                      >
                        Record payment
                      </Button>
                      <Button
                        onClick={() =>
                          setAction({ mode: "link", row: occurrence, item })
                        }
                      >
                        Link existing
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          setAction({ mode: "move", row: occurrence, item })
                        }
                      >
                        Reschedule
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => direct(occurrence, { type: "skip" })}
                      >
                        Skip
                      </Button>
                    </>
                  )}
                </div>
              </article>
            );
          })
        ) : (
          <EmptyState
            title="No occurrences in this view"
            description="Choose a different month or add a recurring item."
          />
        )}
      </section>
      {view !== "Payment history" && scheduledLoans.length > 0 && (
        <section className="panel event-section">
          <h2>Loan installments</h2>
          {scheduledLoans.map(({ loan, date, status }) => (
            <div className="event-data-row" key={loan.id + date}>
              <Link className="text-button" to={"/loans/" + loan.id}>
                {loan.name}
              </Link>
              <small>
                {dayLabel(date)} · {status}
              </small>
              <strong>{inr(loan.emi)}</strong>
            </div>
          ))}
        </section>
      )}
      {error && (
        <p role="alert" className="negative">
          {error}
        </p>
      )}
      <section className="panel event-section">
        <h2>Recurring items and subscriptions</h2>
        {items.length ? (
          <div className="finance-card-grid">
            {items.map((item) => (
              <article className="panel finance-record" key={item.id}>
                <div className="finance-inline">
                  <h2 className="finance-grow">{item.name}</h2>
                  <span className="finance-tag">{item.status}</span>
                </div>
                <p>
                  {item.frequency} · {inr(item.amount)} expected
                  {item.subscription ? " · Subscription" : ""}
                </p>
                <p>{item.description}</p>
                <div className="finance-actions">
                  <Button
                    onClick={() => {
                      setCategory(item.categoryId);
                      setEditor(item);
                    }}
                  >
                    Edit item
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={async () => {
                      const status =
                        item.status === "Active" ? "Paused" : "Active";
                      setError(
                        (await save(
                          request("recurring/" + pathPart(item.id), "PATCH", {
                            status,
                          }),
                          (state) =>
                            saveRecurring(state, { ...item, status }, today),
                        )) ?? "",
                      );
                    }}
                  >
                    {item.status === "Active" ? "Pause" : "Activate"}
                  </Button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="empty-text">
            Create the first recurring item to schedule a bill.
          </p>
        )}
      </section>
      {editor && (
        <PlanningForm
          title={current ? "Edit recurring item" : "Add recurring item"}
          description="A schedule creates future commitments. A posted or matched payment creates the actual expense."
          onClose={() => setEditor(undefined)}
          onSave={(f, revision) => {
            const values = recurringSchema.safeParse({
              id: current?.id ?? nanoid(),
              name: field(f, "name"),
              merchant: field(f, "merchant"),
              description: field(f, "description"),
              notes: field(f, "notes"),
              amount: paise(f, "amount"),
              variable: checked(f, "variable"),
              categoryId: category,
              subcategoryId: field(f, "sub") || undefined,
              accountId: field(f, "account"),
              paymentMethod: field(f, "method"),
              frequency: field(f, "frequency"),
              interval: Number(field(f, "interval")),
              start: field(f, "start"),
              firstDue: field(f, "due"),
              anchor: field(f, "due"),
              end: field(f, "end") || undefined,
              reminderDays: Number(field(f, "reminder")),
              status: field(f, "status"),
              subscription: checked(f, "subscription"),
            });
            if (!values.success)
              return "Enter a valid amount, schedule, category, and account.";
            const { id, ...body } = values.data;
            return save(
              request(
                current ? "recurring/" + pathPart(id) : "recurring",
                current ? "PATCH" : "POST",
                body,
              ),
              (state) => saveRecurring(state, values.data, today),
              revision,
            );
          }}
        >
          <div className="finance-fields">
            <label>
              Name
              <input
                name="name"
                required
                maxLength={80}
                defaultValue={current?.name}
              />
            </label>
            <label>
              Merchant or payee
              <input
                name="merchant"
                required
                maxLength={80}
                defaultValue={current?.merchant}
              />
            </label>
            <label>
              Expected amount in INR
              <input
                name="amount"
                required
                inputMode="decimal"
                defaultValue={current ? current.amount / 100 : ""}
              />
            </label>
            <label>
              Category
              <select
                required
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">Choose category</option>
                {data.categories
                  .filter(
                    (row) =>
                      row.type === "expense" &&
                      (!row.archived || row.id === current?.categoryId),
                  )
                  .map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Subcategory
              <select
                name="sub"
                key={category}
                defaultValue={
                  category === current?.categoryId ? current?.subcategoryId : ""
                }
              >
                <option value="">None</option>
                {data.categories
                  .find(({ id }) => id === category)
                  ?.subcategories.filter(
                    (row) => !row.archived || row.id === current?.subcategoryId,
                  )
                  .map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Default payment account
              <select
                required
                name="account"
                defaultValue={
                  current?.accountId ?? data.planning.preferences.defaultAccount
                }
              >
                {accounts.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Payment method
              <select
                name="method"
                defaultValue={current?.paymentMethod ?? "UPI"}
              >
                {paymentMethods.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Frequency
              <select
                name="frequency"
                defaultValue={current?.frequency ?? "Monthly"}
              >
                {frequencies.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Custom day interval
              <input
                name="interval"
                type="number"
                required
                min={1}
                max={365}
                defaultValue={current?.interval ?? 30}
              />
            </label>
            <label>
              Start date
              <input
                name="start"
                required
                type="date"
                defaultValue={current?.start ?? today}
              />
            </label>
            <label>
              Schedule anchor due date
              <input
                name="due"
                required
                type="date"
                defaultValue={current?.anchor ?? today}
              />
            </label>
            <label>
              End date
              <input name="end" type="date" defaultValue={current?.end} />
            </label>
            <label>
              Reminder lead days
              <input
                name="reminder"
                required
                type="number"
                min={0}
                max={365}
                defaultValue={current?.reminderDays ?? 7}
              />
            </label>
            <label>
              Status
              <select name="status" defaultValue={current?.status ?? "Active"}>
                {planStatuses.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="phase3-check">
            <input
              name="variable"
              type="checkbox"
              defaultChecked={current?.variable}
            />{" "}
            Variable amount
          </label>
          <label className="phase3-check">
            <input
              name="subscription"
              type="checkbox"
              defaultChecked={current?.subscription}
            />{" "}
            Subscription
          </label>
          <label>
            Description
            <input
              name="description"
              maxLength={500}
              defaultValue={current?.description}
            />
          </label>
          <label>
            Notes
            <textarea
              name="notes"
              maxLength={500}
              defaultValue={current?.notes}
            />
          </label>
        </PlanningForm>
      )}
      {action?.mode === "pay" && (
        <Suspense fallback={<p role="status">Loading payment form…</p>}>
          <TransactionForm
            request={{
              mode: "new",
              type: "expense",
              lockedType: true,
              regularOnly: true,
              merchant: action.item.merchant,
              amountInPaise: action.item.amount,
              accountId: action.item.accountId,
              date: action.row.due,
              categoryId: action.item.categoryId,
              subcategoryId: action.item.subcategoryId,
              paymentMethod: action.item.paymentMethod,
            }}
            onClose={close}
            onCommit={(transaction, revision) =>
              commit(action.row, { type: "record", transaction }, revision)
            }
          />
        </Suspense>
      )}
      {action?.mode === "link" && (
        <PlanningForm
          title="Match existing expense"
          description="Link a ledger entry without adding another transaction."
          onClose={close}
          label="Link payment"
          onSave={(f, revision) =>
            commit(
              action.row,
              {
                type: "link",
                transactionId: field(f, "transaction"),
              },
              revision,
            )
          }
        >
          <label>
            Expense
            <select name="transaction" required>
              <option value="">Choose expense</option>
              {links.map((row) => (
                <option value={row.id} key={row.id}>
                  {row.merchant} · {dayLabel(row.date)} ·{" "}
                  {inr(row.amountInPaise)}
                </option>
              ))}
            </select>
          </label>
        </PlanningForm>
      )}
      {action?.mode === "move" && (
        <PlanningForm
          title="Reschedule occurrence"
          description="The occurrence keeps its original identity when the due date changes."
          onClose={close}
          onSave={(f, revision) =>
            commit(
              action.row,
              { type: "reschedule", due: field(f, "date") },
              revision,
            )
          }
        >
          <label>
            New due date
            <input
              name="date"
              type="date"
              defaultValue={action.row.due}
              required
            />
          </label>
        </PlanningForm>
      )}
    </div>
  );
}
