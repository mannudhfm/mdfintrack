import { useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ExpenseScope } from "@/features/financial/model";
import { inr } from "@/utils/format";

export type History = {
  month: string;
  label: string;
  expenses: number;
  income: number;
  surplus: number;
  event: number;
}[];

export function Sparkline({
  values,
  color,
  id,
}: {
  values: number[];
  color: string;
  id: string;
}) {
  return (
    <div className="sparkline" aria-hidden="true">
      <ResponsiveContainer width="100%" height={44} minWidth={0}>
        <AreaChart
          data={values.map((value) => ({ value }))}
          accessibilityLayer={false}
        >
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.26} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide domain={["dataMin - 1", "dataMax + 1"]} />
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={1.8}
            fill={"url(#" + id + ")"}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CashFlow({
  data,
  month,
  title = "Cash flow",
  subtitle = "Income and spending over six months",
}: {
  data: History;
  month: string;
  title?: string;
  subtitle?: string;
}) {
  const [series, setSeries] = useState<"both" | "income" | "expenses">("both");
  return (
    <section className="panel cashflow">
      <header className="panel-header">
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <div className="segments" aria-label="Cash flow series">
          {(["both", "income", "expenses"] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={series === key}
              onClick={() => setSeries(key)}
            >
              {key === "both"
                ? "Both"
                : key === "income"
                  ? "Income"
                  : "Expenses"}
            </button>
          ))}
        </div>
      </header>
      <div className="chart-legend">
        {series !== "expenses" && (
          <span>
            <i style={{ background: "var(--chart-income)" }} /> Income
          </span>
        )}
        {series !== "income" && (
          <span>
            <i style={{ background: "var(--chart-expense)" }} /> Expenses
          </span>
        )}
      </div>
      <div className="cash-chart">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart
            data={data}
            accessibilityLayer
            margin={{ top: 9, right: 2, bottom: 0, left: 0 }}
            barGap={5}
          >
            <CartesianGrid
              vertical={false}
              stroke="var(--border)"
              strokeDasharray="4 5"
            />
            <XAxis
              dataKey="label"
              axisLine={false}
              tickLine={false}
              tickMargin={11}
              tick={{ fill: "var(--muted)", fontSize: 11 }}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              width={43}
              tick={{ fill: "var(--muted)", fontSize: 11 }}
              tickFormatter={(value: number) =>
                value ? "₹" + value / 100000 + "k" : "₹0"
              }
            />
            <Tooltip
              cursor={{ fill: "var(--hover)" }}
              contentStyle={{
                background: "var(--surface-raised)",
                color: "var(--text)",
                border: "1px solid var(--border)",
                borderRadius: 12,
              }}
              itemStyle={{ color: "var(--text)" }}
              formatter={(value) =>
                typeof value === "number" ? inr(value) : String(value)
              }
            />
            {series !== "expenses" && (
              <Bar
                dataKey="income"
                name="Income"
                fill="var(--chart-income)"
                maxBarSize={24}
                radius={[5, 5, 0, 0]}
                isAnimationActive={false}
              >
                {data.map((entry) => (
                  <Cell
                    key={entry.month}
                    fillOpacity={entry.month === month ? 1 : 0.62}
                  />
                ))}
              </Bar>
            )}
            {series !== "income" && (
              <Bar
                dataKey="expenses"
                name="Expenses"
                fill="var(--chart-expense)"
                maxBarSize={24}
                radius={[5, 5, 0, 0]}
                isAnimationActive={false}
              >
                {data.map((entry) => (
                  <Cell
                    key={entry.month}
                    fillOpacity={entry.month === month ? 1 : 0.56}
                  />
                ))}
              </Bar>
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

export type SpendingPoint = { name: string; amount: number; color: string };
export function SpendingBreakdown({
  totalsForScope,
  fixedScope,
}: {
  totalsForScope: (scope: ExpenseScope) => SpendingPoint[];
  fixedScope?: ExpenseScope;
}) {
  const [scope, setScope] = useState<ExpenseScope>("all");
  const [expanded, setExpanded] = useState(false);
  const data = totalsForScope(fixedScope ?? scope);
  const total = data.reduce((sum, item) => sum + item.amount, 0);
  const positive = data.filter((item) => item.amount > 0);
  const chartTotal = positive.reduce((sum, item) => sum + item.amount, 0);

  return (
    <section className="panel category-panel">
      <header className="panel-header">
        <div>
          <h2>Spending breakdown</h2>
          <p>Where your money went</p>
        </div>
        {!fixedScope && (
          <div className="select-control scope-select">
            <select
              aria-label="Expense scope"
              value={scope}
              onChange={(event) => {
                setScope(event.target.value as ExpenseScope);
                setExpanded(false);
              }}
            >
              <option value="all">All expenses</option>
              <option value="regular">Regular expenses</option>
              <option value="event">Event expenses</option>
            </select>
            <ChevronDown size={13} aria-hidden="true" />
          </div>
        )}
      </header>
      <div className="category-content">
        <div className="donut" aria-label={"Total expenses " + inr(total)}>
          {positive.length > 0 && (
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <PieChart>
                <Pie
                  data={positive}
                  dataKey="amount"
                  nameKey="name"
                  innerRadius="78%"
                  outerRadius="99%"
                  cornerRadius={4}
                  paddingAngle={positive.length > 1 ? 3 : 0}
                  stroke="none"
                  startAngle={90}
                  endAngle={-270}
                  isAnimationActive={false}
                >
                  {positive.map(({ name, color }) => (
                    <Cell key={name} fill={color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: "var(--surface-raised)",
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                  }}
                  itemStyle={{ color: "var(--text)" }}
                  formatter={(value) =>
                    typeof value === "number" ? inr(value) : String(value)
                  }
                />
              </PieChart>
            </ResponsiveContainer>
          )}
          <div className="donut-center">
            <small>Total expenses</small>
            <strong>{inr(total)}</strong>
          </div>
        </div>
        {data.length ? (
          <div className="category-list">
            {(expanded ? data : data.slice(0, 4)).map(
              ({ name, amount, color }) => (
                <div className="category-row" key={name}>
                  <i style={{ background: color }} />
                  <span>{name}</span>
                  <strong>{inr(amount)}</strong>
                  <small>
                    {amount < 0
                      ? "Refund"
                      : (chartTotal
                          ? Math.round((amount * 100) / chartTotal)
                          : 0) + "%"}
                  </small>
                </div>
              ),
            )}
            {data.length > 4 && (
              <button
                type="button"
                className="text-button category-more"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded
                  ? "Show fewer categories"
                  : "Show all " + data.length + " categories"}
              </button>
            )}
          </div>
        ) : (
          <p className="empty-text">
            No expenses in this scope for the selected month.
          </p>
        )}
      </div>
      {data.some(({ amount }) => amount < 0) && (
        <p className="empty-text">
          The ring shows positive net spending. Refund credits are included in
          the total.
        </p>
      )}
    </section>
  );
}
