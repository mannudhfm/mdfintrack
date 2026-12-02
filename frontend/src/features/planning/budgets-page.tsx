import { useState } from "react";
import { nanoid } from "@reduxjs/toolkit";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from "recharts";
import { useAppSelector } from "@/app/store";
import { request, pathPart, usePlanningCommit } from "@/app/financial-actions";
import { financeApi } from "@/app/finance-api";
import { useWorkspaceData } from "@/app/workspace-context";

import { Button } from "@/components/ui/button";
import {
  ConfirmAction,
  EmptyState,
  FinanceDialog,
  FinanceIcon,
  PageHeader,
  SummaryCards,
  TransactionList,
} from "@/components/common/finance-ui";
import { offsetPeriod } from "@/features/financial/calculations";
import { budgetOverview } from "@/features/financial/planning-calculations";
import type { CategoryBudget } from "@/features/financial/model";
import { inr, monthLabel } from "@/utils/format";
import { PlanningForm, PlanningMonth } from "./planning-ui";
import { field, paise, put, upsert } from "./helpers";

export function BudgetsPage() {
  const data = useAppSelector((state) => state.financial.data),
    month = useAppSelector((state) => state.workspace.month),
    commit = usePlanningCommit();
  const [form, setForm] = useState<"monthly" | "allocation" | CategoryBudget>();
  const [category, setCategory] = useState("");
  const [confirm, setConfirm] = useState<
    "copy" | "copy allocations" | "remove" | CategoryBudget
  >();
  const [inspect, setInspect] = useState<CategoryBudget>();
  const [error, setError] = useState("");
  const authenticated = Boolean(useWorkspaceData());
  const budget = financeApi.useBudgetsQuery(month, { skip: !authenticated });
  const current = budget.currentData?.data ?? budgetOverview(data, month);
  const previous = offsetPeriod(month, -1),
    source = data.planning.budgets.find((row) => row.month === previous);
  const inspected = current.rows.find(
    ({ allocation }) => allocation.id === inspect?.id,
  );
  const history = [...data.planning.budgets]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((row) => ({
      month: row.month,
      label: monthLabel(row.month, "MMM yy"),
      planned: row.amount,
      actual: budgetOverview(data, row.month).actual,
    }));
  const edit = typeof form === "object" ? form : undefined;
  async function confirmChanges() {
    if (!confirm) return;
    const route = "budgets/" + month;
    const next =
      confirm === "copy" || confirm === "copy allocations"
        ? request(route + "/copy", "POST", {
            allocationsOnly: confirm === "copy allocations",
          })
        : confirm === "remove"
          ? request(route, "DELETE")
          : request(route + "/allocations/" + pathPart(confirm.id), "DELETE");
    const saving = commit(next, (state) => {
      const plan = state.planning;
      if ((confirm === "copy" || confirm === "copy allocations") && source)
        return {
          data: {
            ...state,
            planning: {
              ...plan,
              budgets:
                confirm === "copy"
                  ? put(
                      plan.budgets,
                      { ...source, month },
                      (row) => row.month === month,
                    )
                  : plan.budgets,
              categoryBudgets: [
                ...plan.categoryBudgets.filter((row) => row.month !== month),
                ...plan.categoryBudgets
                  .filter((row) => row.month === previous)
                  .map((row) => ({ ...row, month, id: nanoid() })),
              ],
            },
          },
          message: "Budget and allocations copied.",
        };
      if (confirm === "remove") {
        if (budgetOverview(state, month).transactions.length)
          return "Only an unused monthly budget can be removed.";
        return {
          data: {
            ...state,
            planning: {
              ...plan,
              budgets: plan.budgets.filter((row) => row.month !== month),
              categoryBudgets: plan.categoryBudgets.filter(
                (row) => row.month !== month,
              ),
            },
          },
          message: "Budget removed.",
        };
      }
      if (!confirm || typeof confirm === "string")
        return "Choose a planning action.";
      return {
        data: {
          ...state,
          planning: {
            ...plan,
            categoryBudgets: plan.categoryBudgets.filter(
              (row) => row.id !== confirm.id,
            ),
          },
        },
        message: "Allocation removed.",
      };
    });
    const issue = saving instanceof Promise ? await saving : saving;
    setError(issue ?? "");
    if (!issue) setConfirm(undefined);
  }
  return (
    <div className="finance-page">
      <PageHeader
        title="Budgets"
        description="Plan monthly spending and track regular expenses from the ledger."
      >
        <Button variant="primary" onClick={() => setForm("monthly")}>
          {current.budget ? "Edit budget" : "Create budget"}
        </Button>
        <Button disabled={!source} onClick={() => setConfirm("copy")}>
          Copy previous month budget
        </Button>
      </PageHeader>
      <section className="panel event-section">
        <PlanningMonth />
        <p className="empty-text">
          {monthLabel(month)} · Regular expenses · {current.status}
        </p>
      </section>
      <SummaryCards
        items={[
          {
            label: "Planned budget",
            value: current.budget ? inr(current.budget.amount) : "—",
          },
          { label: "Net regular spending", value: inr(current.actual) },
          {
            label: "Remaining budget",
            value:
              current.remaining === undefined ? "—" : inr(current.remaining),
          },
          {
            label: "Utilization",
            value: current.budget?.amount
              ? Math.round((current.actual * 100) / current.budget.amount) + "%"
              : "—",
          },
          {
            label: "Categories over budget",
            value: new Set(
              current.rows
                .filter(({ status }) => status === "Over budget")
                .map(({ allocation }) => allocation.categoryId),
            ).size,
          },
          {
            label: "Categories approaching limit",
            value: new Set(
              current.rows
                .filter(({ status }) => status === "Approaching limit")
                .map(({ allocation }) => allocation.categoryId),
            ).size,
          },
        ]}
      />
      <section className="panel event-section">
        <div className="panel-header">
          <div>
            <h2>Category allocations</h2>
            <p>
              {inr(current.allocated)} allocated · Parent limits include their
              subcategories.
            </p>
          </div>
          {current.budget && (
            <div className="finance-actions">
              <Button
                onClick={() => {
                  setCategory("");
                  setForm("allocation");
                }}
              >
                Add allocation
              </Button>
              {source && (
                <Button onClick={() => setConfirm("copy allocations")}>
                  Copy previous allocations
                </Button>
              )}
            </div>
          )}
        </div>
        {current.budget && current.allocated > current.budget.amount && (
          <p className="warning" role="status">
            Top-level allocations exceed the monthly budget.
          </p>
        )}
        {current.rows.length ? (
          current.rows.map((row) => (
            <article className="event-data-row" key={row.allocation.id}>
              {row.category && (
                <FinanceIcon
                  icon={row.category.icon}
                  color={row.category.color}
                />
              )}
              <div className="finance-grow">
                <strong>{row.label}</strong>
                <small>
                  {row.transactions.length} transactions · {row.status}
                </small>
                {row.childTotal > row.allocation.amount && (
                  <small className="warning">
                    Subcategory limits exceed the parent limit.
                  </small>
                )}
              </div>
              <div>
                <strong>
                  {inr(row.actual)} / {inr(row.allocation.amount)}
                </strong>
                <small>
                  {inr(row.allocation.amount - row.actual)} remaining ·{" "}
                  {row.allocation.amount
                    ? Math.round((row.actual * 100) / row.allocation.amount) +
                      "%"
                    : "—"}
                </small>
              </div>
              <div className="finance-actions">
                <Button onClick={() => setInspect(row.allocation)}>
                  Transactions
                </Button>
                <Button
                  onClick={() => {
                    setCategory(row.allocation.categoryId);
                    setForm(row.allocation);
                  }}
                >
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setConfirm(row.allocation)}
                >
                  Remove
                </Button>
              </div>
            </article>
          ))
        ) : (
          <EmptyState
            title="No category allocations"
            description="Create a monthly budget or add a category limit."
          />
        )}
        {current.budget && !current.transactions.length && (
          <Button onClick={() => setConfirm("remove")}>
            Remove unused budget
          </Button>
        )}
      </section>
      <section className="panel event-section">
        <div className="panel-header">
          <div>
            <h2>Budget history</h2>
            <p>Planned and actual regular spending for saved months.</p>
          </div>
        </div>
        {history.length ? (
          <>
            <div className="finance-chart">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={history} accessibilityLayer>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "var(--muted)" }} />
                  <Legend />
                  <Tooltip
                    formatter={(value) =>
                      typeof value === "number" ? inr(value) : "—"
                    }
                  />
                  <Bar
                    dataKey="planned"
                    name="Planned"
                    fill="var(--chart-income)"
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="actual"
                    name="Net spending"
                    fill="var(--chart-expense)"
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            {history.map((row) => (
              <div className="event-data-row" key={row.month}>
                <strong>{row.label}</strong>
                <span>
                  {inr(row.planned)} planned · {inr(row.actual)} spent
                </span>
                <small>
                  {row.actual > row.planned
                    ? inr(row.actual - row.planned) + " over budget"
                    : "Within planned limit"}
                </small>
              </div>
            ))}
          </>
        ) : (
          <p className="empty-text">Saved budgets appear here.</p>
        )}
        <details>
          <summary>Category trends</summary>
          {history.map((row) => (
            <div key={row.month} className="event-data-row">
              <strong>{row.label}</strong>
              <span>
                {budgetOverview(data, row.month)
                  .rows.filter(({ allocation }) => !allocation.subcategoryId)
                  .map((value) => value.label + " " + inr(value.actual))
                  .join(" · ") || "No category limits"}
              </span>
            </div>
          ))}
        </details>
      </section>
      {error && (
        <p role="alert" className="negative">
          {error}
        </p>
      )}
      {form === "monthly" && (
        <PlanningForm
          title={
            current.budget ? "Edit monthly budget" : "Create monthly budget"
          }
          description={monthLabel(month) + " · Regular expenses"}
          onClose={() => setForm(undefined)}
          onSave={(f, revision) => {
            const amount = paise(f, "amount");
            if (amount === null) return "Enter a valid INR amount.";
            return commit(
              request("budgets", "POST", {
                month,
                amount,
                warning: Number(field(f, "warning")),
              }),
              (state) => ({
                data: {
                  ...state,
                  planning: {
                    ...state.planning,
                    budgets: put(
                      state.planning.budgets,
                      { month, amount, warning: Number(field(f, "warning")) },
                      (row) => row.month === month,
                    ),
                  },
                },
                message: "Monthly budget saved.",
              }),
              revision,
            );
          }}
        >
          <label>
            Planned amount in INR
            <input
              name="amount"
              required
              inputMode="decimal"
              defaultValue={current.budget ? current.budget.amount / 100 : ""}
            />
          </label>
          <label>
            Warning threshold (%)
            <input
              name="warning"
              required
              type="number"
              min={1}
              max={100}
              defaultValue={
                current.budget?.warning ??
                data.planning.preferences.budgetWarning
              }
            />
          </label>
        </PlanningForm>
      )}
      {form && form !== "monthly" && (
        <PlanningForm
          title={edit ? "Edit category allocation" : "Add category allocation"}
          description="A subcategory limit sits within its parent when both exist."
          onClose={() => setForm(undefined)}
          onSave={(f, revision) => {
            const amount = paise(f, "amount");
            if (amount === null) return "Enter a valid INR amount.";
            const route = "budgets/" + month + "/allocations";
            const body = {
              categoryId: category,
              subcategoryId: field(f, "sub") || undefined,
              amount,
            };
            return commit(
              request(
                edit ? route + "/" + pathPart(edit.id) : route,
                edit ? "PATCH" : "POST",
                body,
              ),
              (state) => ({
                data: {
                  ...state,
                  planning: {
                    ...state.planning,
                    categoryBudgets: upsert(state.planning.categoryBudgets, {
                      id: edit?.id ?? nanoid(),
                      month,
                      categoryId: category,
                      subcategoryId: field(f, "sub") || undefined,
                      amount,
                    }),
                  },
                },
                message: "Allocation saved.",
              }),
              revision,
            );
          }}
        >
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
                    (!row.archived || row.id === edit?.categoryId),
                )
                .map(({ id, name }) => (
                  <option value={id} key={id}>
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
                edit?.categoryId === category ? edit?.subcategoryId : ""
              }
            >
              <option value="">Whole category</option>
              {data.categories
                .find(({ id }) => id === category)
                ?.subcategories.filter(
                  (row) => !row.archived || row.id === edit?.subcategoryId,
                )
                .map(({ id, name }) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Limit in INR
            <input
              name="amount"
              required
              inputMode="decimal"
              defaultValue={edit ? edit.amount / 100 : ""}
            />
          </label>
        </PlanningForm>
      )}
      {confirm && (
        <ConfirmAction
          title={
            confirm === "copy"
              ? "Copy previous month budget?"
              : confirm === "copy allocations"
                ? "Copy previous month allocations?"
                : "Remove budget plan?"
          }
          description={
            confirm === "copy"
              ? "The copy replaces any plan already saved for this month."
              : confirm === "copy allocations"
                ? "This replaces category limits for the month and keeps the overall monthly limit."
                : "Ledger transactions stay available."
          }
          label={
            confirm === "copy"
              ? "Copy budget"
              : confirm === "copy allocations"
                ? "Copy allocations"
                : "Remove"
          }
          onClose={() => setConfirm(undefined)}
          onConfirm={confirmChanges}
        />
      )}
      {inspected && (
        <FinanceDialog
          drawer
          title={inspected.label}
          description="Regular expenses and refunds in this allocation."
          onClose={() => setInspect(undefined)}
        >
          <TransactionList rows={inspected.transactions} />
        </FinanceDialog>
      )}
    </div>
  );
}
