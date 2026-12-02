import { nanoid } from "@reduxjs/toolkit";
import { addMonths, parseISO } from "date-fns";
import {
  Car,
  GraduationCap,
  Heart,
  House,
  PiggyBank,
  Target,
} from "lucide-react";
import { useState } from "react";
import { useAppSelector } from "@/app/store";
import { request, pathPart, usePlanningCommit } from "@/app/financial-actions";

import {
  EmptyState,
  PageHeader,
  SummaryCards,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import { dateOnly } from "@/features/financial/calculations";
import {
  goalTypes,
  planStatuses,
  rupeesToPaise,
  savingsAllocationSchema,
  savingsGoalSchema,
  type SavingsGoal,
} from "@/features/financial/model";
import {
  availableSavings,
  monthsTo,
  reservedSavings,
} from "@/features/financial/planning-calculations";
import { isAsset } from "@/features/financial/planning-integrity";
import { dayLabel, inr } from "@/utils/format";
import { field, paise, upsert } from "./helpers";
import { PlanningForm } from "./planning-ui";
import { allocateSavings } from "./savings-commands";

const icons = {
  target: Target,
  heart: Heart,
  car: Car,
  house: House,
  education: GraduationCap,
  piggy: PiggyBank,
};
const colors = ["#a48bfc", "#65e0bb", "#ffac66", "#7fc3ff"];
const actions = [
  "Reserve funds",
  "Transfer and reserve",
  "Link transfer",
  "Release funds",
  "Release and transfer",
] as const;
type Funding = (typeof actions)[number];

export function SavingsPage() {
  const data = useAppSelector((s) => s.financial.data),
    commit = usePlanningCommit();
  const [editor, setEditor] = useState<SavingsGoal | "new">();
  const [fund, setFund] = useState<SavingsGoal>();
  const [action, setAction] = useState<Funding>("Reserve funds");
  const [amount, setAmount] = useState("100000"),
    [currentValue, setCurrentValue] = useState("0"),
    [monthly, setMonthly] = useState("5000");
  const today = dateOnly(new Date());
  const [targetDate, setTargetDate] = useState(
    dateOnly(addMonths(parseISO(today), 12)),
  );
  const accountOptions = data.accounts.filter(
    (account) => !account.archived && isAsset(account),
  );
  const names = new Map(data.accounts.map(({ id, name }) => [id, name]));
  const goals = data.planning.goals.map((goal) => ({
    ...goal,
    saved: reservedSavings(data, { goalId: goal.id }),
  }));
  const active = goals.filter(({ status }) => status === "Active");
  const target = active.reduce((sum, row) => sum + row.amount, 0);
  const saved = active.reduce((sum, row) => sum + row.saved, 0);
  const remaining = active.reduce(
    (sum, row) => sum + Math.max(0, row.amount - row.saved),
    0,
  );
  const goal = editor === "new" ? undefined : editor;
  const linkedTransfers = new Set(
    data.planning.savings.map(({ transferId }) => transferId),
  );
  const eligibleTransfers = data.transactions.filter(
    (row) =>
      row.type === "transfer" &&
      !linkedTransfers.has(row.id) &&
      accountOptions.some(({ id }) => id === row.accountId) &&
      accountOptions.some(({ id }) => id === row.destinationAccountId) &&
      (!fund?.linkedAccountId ||
        row.destinationAccountId === fund.linkedAccountId),
  );
  const needed = Math.max(
    0,
    (rupeesToPaise(amount) ?? 0) - (rupeesToPaise(currentValue) ?? 0),
  );
  const offered = rupeesToPaise(monthly) ?? 0;
  const duration = offered > 0 ? Math.ceil(needed / offered) : 0;
  const estimate =
    duration && duration < 1200
      ? dayLabel(dateOnly(addMonths(parseISO(today), duration)))
      : duration >= 1200
        ? "More than 100 years"
        : needed
          ? "Enter a monthly contribution"
          : "Already funded";

  return (
    <div className="finance-page">
      <PageHeader
        title="Savings Goals"
        description="Reserve existing funds for your priorities and see what you need to contribute next."
      >
        <Button variant="primary" onClick={() => setEditor("new")}>
          Create goal
        </Button>
      </PageHeader>
      <SummaryCards
        items={[
          { label: "Active goals", value: active.length },
          { label: "Active targets", value: inr(target) },
          { label: "Reserved for active goals", value: inr(saved) },
          { label: "Funding still needed", value: inr(remaining) },
          {
            label: "Completed goals",
            value: goals.filter(({ status }) => status === "Completed").length,
          },
        ]}
      />
      <section className="panel event-section">
        <h2>Your goals</h2>
        {goals.length ? (
          <div className="finance-card-grid">
            {goals.map((row) => {
              const Icon = icons[row.icon as keyof typeof icons] ?? Target,
                remaining = Math.max(0, row.amount - row.saved),
                percent = Math.round((row.saved * 100) / row.amount);
              return (
                <article key={row.id} className="panel finance-record">
                  <div className="finance-inline">
                    <Icon size={21} color={row.color} />
                    <h2 className="finance-grow">{row.name}</h2>
                    <span className="finance-tag">{row.status}</span>
                  </div>
                  <p>
                    {row.type} · {row.priority} priority
                  </p>
                  <strong>
                    {inr(row.saved)} of {inr(row.amount)} reserved
                  </strong>
                  <progress
                    value={Math.min(percent, 100)}
                    max={100}
                    aria-label={row.name + " funding"}
                  />
                  <small>
                    {percent}% funded · {inr(remaining)} remaining
                  </small>
                  <p>
                    Target {dayLabel(row.target)} ·{" "}
                    {row.target < today
                      ? "Date passed"
                      : monthsTo(row.target, today) + " months left"}
                  </p>
                  <p>
                    {inr(Math.ceil(remaining / monthsTo(row.target, today)))}{" "}
                    needed per month
                  </p>
                  {row.linkedAccountId && (
                    <small>Linked to {names.get(row.linkedAccountId)}</small>
                  )}
                  {row.notes && <p>{row.notes}</p>}
                  <div className="finance-actions">
                    <Button onClick={() => setEditor(row)}>Edit goal</Button>
                    {row.status !== "Archived" && (
                      <Button
                        variant="primary"
                        onClick={() => {
                          setAction(
                            row.status === "Active"
                              ? "Reserve funds"
                              : "Release funds",
                          );
                          setFund(row);
                        }}
                      >
                        Manage funds
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="No savings goals"
            description="Create a goal to plan your next purchase or reserve an emergency fund."
          />
        )}
      </section>
      <section className="panel event-section">
        <h2>Available funding by account</h2>
        <p className="empty-text">
          A reservation leaves your account balance in place. A transfer moves
          money between accounts.
        </p>
        {accountOptions.map(({ id, name }) => {
          const available = availableSavings(data, id);
          return (
            <div className="event-data-row" key={id}>
              <strong>{name}</strong>
              <span className={available < 0 ? "negative" : ""}>
                {inr(available)} available{" "}
                {available < 0 ? "· Reservations exceed account funds" : ""}
              </span>
            </div>
          );
        })}
      </section>
      <section className="panel event-section">
        <h2>Funding history</h2>
        {data.planning.savings.length ? (
          [...data.planning.savings].reverse().map((row) => (
            <div className="event-data-row" key={row.id}>
              <strong>{goals.find(({ id }) => id === row.goalId)?.name}</strong>
              <span>
                {row.kind === "reserve" ? "Reserved" : "Released"}{" "}
                {inr(row.amount)}
              </span>
              <small>
                {dayLabel(row.date)} · {names.get(row.accountId)} ·{" "}
                {row.transferId ? "With account transfer" : "Reservation only"}
                {row.notes ? " · " + row.notes : ""}
              </small>
            </div>
          ))
        ) : (
          <p className="empty-text">Funding and release records appear here.</p>
        )}
      </section>
      <section className="panel event-section finance-form">
        <h2>Savings calculator</h2>
        <div className="finance-fields">
          <label>
            Target amount in INR
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            Current allocation in INR
            <input
              inputMode="decimal"
              value={currentValue}
              onChange={(e) => setCurrentValue(e.target.value)}
            />
          </label>
          <label>
            Target date
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
            />
          </label>
          <label>
            Monthly contribution in INR
            <input
              inputMode="decimal"
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
            />
          </label>
        </div>
        <p>
          Estimated completion {estimate}.{" "}
          {targetDate &&
            inr(Math.ceil(needed / monthsTo(targetDate, today))) +
              " per month for your target date."}{" "}
          Assumes zero returns.
        </p>
      </section>
      {editor && (
        <PlanningForm
          title={goal ? "Edit goal" : "Create savings goal"}
          description="A goal tracks reserved funds from your asset accounts."
          onClose={() => setEditor(undefined)}
          onSave={(f, revision) => {
            const parsed = savingsGoalSchema.safeParse({
              id: goal?.id ?? nanoid(),
              name: field(f, "name"),
              type: field(f, "type"),
              amount: paise(f, "amount"),
              target: field(f, "target"),
              start: field(f, "start"),
              linkedAccountId: field(f, "account") || undefined,
              priority: field(f, "priority"),
              color: field(f, "color"),
              icon: field(f, "icon"),
              notes: field(f, "notes"),
              status: field(f, "status"),
            });
            if (!parsed.success) return "Enter a valid goal, amount and dates.";
            const initial = paise(f, "initial"),
              entry = parsed.data;
            if (field(f, "initial") && (initial === null || initial < 0))
              return "Enter a valid initial allocation.";
            const { id, ...goalBody } = entry;
            return commit(
              request(
                goal ? "savings/" + pathPart(id) : "savings",
                goal ? "PATCH" : "POST",
                { ...goalBody, initial: initial || undefined },
              ),
              (state) => {
                const updated = {
                  ...state,
                  planning: {
                    ...state.planning,
                    goals: upsert(state.planning.goals, entry),
                  },
                };
                if (initial && initial > 0)
                  return entry.linkedAccountId
                    ? allocateSavings(updated, {
                        id: nanoid(),
                        goalId: entry.id,
                        accountId: entry.linkedAccountId,
                        amount: initial,
                        date: entry.start,
                        kind: "reserve",
                        notes: "Initial allocation",
                      })
                    : "Choose a linked account for the initial allocation.";
                return { data: updated, message: "Savings goal saved." };
              },
              revision,
            );
          }}
        >
          <div className="finance-fields">
            <label>
              Goal name
              <input
                name="name"
                maxLength={80}
                required
                defaultValue={goal?.name}
              />
            </label>
            <label>
              Goal type
              <select name="type" defaultValue={goal?.type}>
                {goalTypes.map((type) => (
                  <option key={type}>{type}</option>
                ))}
              </select>
            </label>
            <label>
              Target amount in INR
              <input
                name="amount"
                inputMode="decimal"
                required
                defaultValue={goal ? goal.amount / 100 : ""}
              />
            </label>
            <label>
              Target date
              <input
                name="target"
                type="date"
                required
                defaultValue={goal?.target ?? targetDate}
              />
            </label>
            <label>
              Start date
              <input
                name="start"
                type="date"
                required
                defaultValue={goal?.start ?? today}
              />
            </label>
            <label>
              Linked account
              <select name="account" defaultValue={goal?.linkedAccountId}>
                <option value="">None</option>
                {data.accounts
                  .filter(
                    (row) =>
                      isAsset(row) &&
                      (!row.archived || row.id === goal?.linkedAccountId),
                  )
                  .map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
            {!goal && (
              <label>
                Initial allocation in INR
                <input name="initial" inputMode="decimal" />
              </label>
            )}
            <label>
              Priority
              <select name="priority" defaultValue={goal?.priority ?? "Normal"}>
                {["High", "Normal", "Low"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Icon
              <select name="icon" defaultValue={goal?.icon}>
                {Object.keys(icons).map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Color
              <select name="color" defaultValue={goal?.color}>
                {colors.map((color, index) => (
                  <option key={color} value={color}>
                    {["Violet", "Mint", "Amber", "Blue"][index]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select name="status" defaultValue={goal?.status}>
                {planStatuses.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Notes
            <textarea name="notes" maxLength={500} defaultValue={goal?.notes} />
          </label>
        </PlanningForm>
      )}
      {fund && (
        <PlanningForm
          title={"Manage funds · " + fund.name}
          description="Reservations and releases are tracked separately from the ledger."
          onClose={() => setFund(undefined)}
          onSave={(f, revision) => {
            const transfer = eligibleTransfers.find(
              ({ id }) => id === field(f, "transfer"),
            );
            const parsed = savingsAllocationSchema.safeParse({
              id: nanoid(),
              goalId: fund.id,
              accountId:
                transfer?.type === "transfer"
                  ? transfer.destinationAccountId
                  : field(f, "account"),
              amount: transfer?.amountInPaise ?? paise(f, "amount"),
              kind: action.startsWith("Release") ? "release" : "reserve",
              transferId: transfer?.id,
              date: field(f, "date"),
              notes: field(f, "notes"),
            });
            if (!parsed.success || (action === "Link transfer" && !transfer))
              return "Choose valid funding details.";
            if (action === "Transfer and reserve" && !fund.linkedAccountId)
              return "Set a linked account on the goal first.";
            const { id, goalId, ...allocation } = parsed.data;
            void id;
            return commit(
              request("savings/" + pathPart(goalId) + "/allocations", "POST", {
                ...allocation,
                counterpartId: field(f, "counterpart") || undefined,
              }),
              (state) =>
                allocateSavings(
                  state,
                  parsed.data,
                  field(f, "counterpart") || undefined,
                ),
              revision,
            );
          }}
        >
          <label>
            Funding action
            <select
              value={action}
              onChange={(e) => setAction(e.target.value as Funding)}
            >
              {actions
                .filter(
                  (value) =>
                    fund.status === "Active" || value.startsWith("Release"),
                )
                .map((value) => (
                  <option key={value}>{value}</option>
                ))}
            </select>
          </label>
          <div className="finance-fields">
            {action === "Link transfer" ? (
              <label>
                Eligible transfer
                <select name="transfer" required>
                  <option value="">Choose transfer</option>
                  {eligibleTransfers.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.merchant} · {inr(row.amountInPaise)} ·{" "}
                      {dayLabel(row.date)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label>
                  Funding account
                  <select
                    name="account"
                    defaultValue={fund.linkedAccountId}
                    key={action}
                    required
                  >
                    {accountOptions
                      .filter(
                        ({ id }) =>
                          action !== "Transfer and reserve" ||
                          id === fund.linkedAccountId,
                      )
                      .map(({ id, name }) => (
                        <option value={id} key={id}>
                          {name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Amount in INR
                  <input name="amount" required inputMode="decimal" />
                </label>
              </>
            )}
            {(action === "Transfer and reserve" ||
              action === "Release and transfer") && (
              <label>
                {action === "Transfer and reserve"
                  ? "Transfer from"
                  : "Transfer to"}
                <select name="counterpart" required>
                  <option value="">Choose account</option>
                  {accountOptions.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Date
              <input
                name="date"
                type="date"
                min={fund.start}
                defaultValue={today}
                max={today}
                required
              />
            </label>
          </div>
          <label>
            Notes
            <textarea name="notes" maxLength={500} />
          </label>
        </PlanningForm>
      )}
    </div>
  );
}
