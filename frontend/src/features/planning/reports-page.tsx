import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAppSelector } from "@/app/store";
import { financeApi } from "@/app/finance-api";
import { apiError } from "@/app/api";
import { useWorkspaceData } from "@/app/workspace-context";
import {
  EmptyState,
  PageHeader,
  SummaryCards,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import { dateOnly } from "@/features/financial/calculations";
import {
  dateSchema,
  reportPeriods,
  transactionLabels,
  transactionTypes,
} from "@/features/financial/model";
import { dayLabel, inr } from "@/utils/format";
import {
  csvText,
  downloadLocal,
  makeReport,
  periodRange,
  reportInsights,
  reportTransactions,
  reportTypes,
  transactionCSV,
  type Filters,
  type ReportType,
} from "./report-data";

export function ReportsPage() {
  const data = useAppSelector((s) => s.financial.data),
    month = useAppSelector((s) => s.workspace.month);
  const preferences = data.planning.preferences;
  const [query] = useSearchParams();
  const [type, setType] = useState<ReportType>(
      query.get("report") === "net-worth"
        ? "Tracked net worth"
        : "Income and expenses",
    ),
    [period, setPeriod] = useState(preferences.reportPeriod);
  const [custom, setCustom] = useState(
    periodRange("Current month", month, preferences.yearStart),
  );
  const [filters, setFilters] = useState<Filters>({
    account: "",
    category: "",
    subcategory: "",
    type: "",
    event: "",
    scope: "all",
  });
  const today = dateOnly(new Date()),
    range =
      period === "Custom"
        ? custom
        : periodRange(period, month, preferences.yearStart);
  const valid =
    dateSchema.safeParse(range.from).success &&
    dateSchema.safeParse(range.to).success &&
    range.from <= range.to;
  const authenticated = Boolean(useWorkspaceData());
  const params = {
    type,
    period,
    month,
    from: period === "Custom" ? range.from : undefined,
    to: period === "Custom" ? range.to : undefined,
    scope: filters.scope,
    transactionType: filters.type || undefined,
    account: filters.account || undefined,
    category: filters.category || undefined,
    subcategory: filters.subcategory || undefined,
    event: filters.event || undefined,
  };
  const official = financeApi.useReportQuery(params, {
    skip: !valid || !authenticated,
  });
  const [csv, csvState] = financeApi.useReportCsvMutation();
  const [csvRows, rowsState] = financeApi.useTransactionsCsvMutation();
  const [exportIssue, setExportIssue] = useState("");
  const report = authenticated
    ? official.currentData?.data.report
    : valid
      ? makeReport(type, data, range, filters, today)
      : undefined;
  const entries = valid ? reportTransactions(data, range, filters) : [];
  const insights = authenticated
    ? (official.currentData?.data.insights ?? [])
    : valid
      ? reportInsights(data, entries, range)
      : [];
  const category = data.categories.find(({ id }) => id === filters.category);
  const filterLegends = [
    data.accounts.find(({ id }) => id === filters.account)?.name,
    category?.name,
    category?.subcategories.find(({ id }) => id === filters.subcategory)?.name,
    filters.type ? transactionLabels[filters.type] : undefined,
    data.events.find(({ id }) => id === filters.event)?.name,
    filters.scope === "all"
      ? undefined
      : filters.scope === "regular"
        ? "Regular expenses"
        : "Event expense scope",
  ].filter(Boolean);
  const charts =
    report?.rows.length && report.rows.length <= 72
      ? report.rows.slice(0, 24).map((row) => ({
          name: row.label,
          amount: row.values.at(-1) ?? 0,
          first: row.values[0],
        }))
      : [];
  const filename =
    type.toLowerCase().replaceAll(" ", "-") + "-" + range.from + "_" + range.to;
  const setting = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((old) => ({ ...old, [key]: value }));
  return (
    <div className="finance-page reports-page">
      {official.isFetching && <p role="status">Loading report…</p>}
      {official.isError && (
        <p role="alert">
          {apiError(official.error).message}{" "}
          <Button onClick={() => void official.refetch()}>Retry</Button>
        </p>
      )}
      {exportIssue && <p role="alert">{exportIssue}</p>}
      <PageHeader
        title="Reports & Insights"
        description="Review spending, cash movement and commitments from your tracked ledger."
      />
      <section className="panel event-section finance-form report-controls">
        <h2>Report filters</h2>
        <div className="finance-fields">
          <label>
            Report
            <select
              value={type}
              onChange={(e) => setType(e.target.value as ReportType)}
            >
              {reportTypes.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            Reporting period
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as typeof period)}
            >
              {reportPeriods.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          {period === "Custom" && (
            <>
              <label>
                Start date
                <input
                  type="date"
                  value={custom.from}
                  onChange={(e) =>
                    setCustom({ ...custom, from: e.target.value })
                  }
                />
              </label>
              <label>
                End date
                <input
                  type="date"
                  value={custom.to}
                  onChange={(e) => setCustom({ ...custom, to: e.target.value })}
                />
              </label>
            </>
          )}
          <label>
            Account
            <select
              value={filters.account}
              onChange={(e) => setting("account", e.target.value)}
            >
              <option value="">All accounts</option>
              {data.accounts.map(({ id, name }) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Category
            <select
              value={filters.category}
              onChange={(e) =>
                setFilters({
                  ...filters,
                  category: e.target.value,
                  subcategory: "",
                })
              }
            >
              <option value="">All categories</option>
              {data.categories.map(({ id, name }) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Subcategory
            <select
              disabled={!category?.subcategories.length}
              value={filters.subcategory}
              onChange={(e) => setting("subcategory", e.target.value)}
            >
              <option value="">All subcategories</option>
              {category?.subcategories.map(({ id, name }) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Transaction type
            <select
              value={filters.type}
              onChange={(e) =>
                setting("type", e.target.value as Filters["type"])
              }
            >
              <option value="">All types</option>
              {transactionTypes.map((value) => (
                <option key={value} value={value}>
                  {transactionLabels[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Event
            <select
              value={filters.event}
              onChange={(e) => setting("event", e.target.value)}
            >
              <option value="">All events</option>
              {data.events.map(({ id, name }) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Expense scope
            <select
              value={filters.scope}
              onChange={(e) =>
                setting("scope", e.target.value as Filters["scope"])
              }
            >
              <option value="all">All activity</option>
              <option value="regular">Regular expenses</option>
              <option value="event">Event expenses</option>
            </select>
          </label>
        </div>
        <div className="finance-actions">
          <Button
            disabled={!report || csvState.isLoading}
            onClick={async () => {
              if (authenticated) {
                setExportIssue("");
                try {
                  downloadLocal(
                    filename + ".csv",
                    await csv(params).unwrap(),
                    "text/csv;charset=utf-8",
                  );
                } catch (error) {
                  setExportIssue(apiError(error).message);
                }
                return;
              }
              if (report)
                downloadLocal(
                  filename + ".csv",
                  csvText([
                    [
                      "Label",
                      "Date",
                      ...report.columns.map((value) => value + " (INR)"),
                    ],
                    ...report.rows.map((row) => [
                      row.label,
                      row.date ?? "",
                      ...row.values.map((value) => value / 100),
                    ]),
                  ]),
                  "text/csv;charset=utf-8",
                );
            }}
          >
            Export report CSV
          </Button>
          <Button
            disabled={
              (authenticated ? !report : !entries.length) || rowsState.isLoading
            }
            onClick={async () => {
              setExportIssue("");
              try {
                downloadLocal(
                  "transactions-" + range.from + "_" + range.to + ".csv",
                  authenticated
                    ? await csvRows({
                        from: range.from,
                        to: range.to,
                        scope: filters.scope,
                        type: filters.type || undefined,
                        account: params.account,
                        category: params.category,
                        subcategory: params.subcategory,
                        event: params.event,
                      }).unwrap()
                    : transactionCSV(entries),
                  "text/csv;charset=utf-8",
                );
              } catch (error) {
                setExportIssue(apiError(error).message);
              }
            }}
          >
            Export transactions CSV
          </Button>
          <Button
            variant="primary"
            disabled={!report}
            onClick={() => window.print()}
          >
            Print / Save as PDF
          </Button>
        </div>
      </section>
      {report ? (
        <article className="report-print finance-page">
          <section className="panel event-section">
            <small>MD FinTrack</small>
            <h2>{type}</h2>
            <p>
              {dayLabel(range.from)} – {dayLabel(range.to)}
            </p>
            <p>
              {filterLegends.length
                ? filterLegends.join(" · ")
                : "All accounts and activity"}
            </p>
            <p className="empty-text">
              Generated {dayLabel(today)}. {report.description}
            </p>
          </section>
          <SummaryCards
            items={report.metrics.map((item) => ({
              ...item,
              value: inr(item.value),
            }))}
          />
          {charts.length > 0 && (
            <section className="panel event-section report-chart">
              <h2>Financial breakdown</h2>
              <div
                className="planning-chart"
                role="img"
                aria-label={type + " chart"}
              >
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <ComposedChart data={charts}>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis
                      dataKey="name"
                      minTickGap={52}
                      hide={charts.length > 12}
                    />
                    <YAxis width={86} tickFormatter={(value) => inr(value)} />
                    <Tooltip formatter={(value) => inr(Number(value ?? 0))} />
                    <Bar
                      name={report.columns.at(-1)}
                      dataKey="amount"
                      fill="#a48bfc"
                      radius={[4, 4, 0, 0]}
                    />
                    {report.columns.length > 1 && (
                      <Line
                        name={report.columns[0]}
                        type="monotone"
                        dataKey="first"
                        stroke="#419394"
                        dot={false}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}
          <section className="panel event-section">
            <h2>Report detail</h2>
            {report.rows.length ? (
              <div
                className="planning-table"
                tabIndex={0}
                role="region"
                aria-label={type + " table"}
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Label</th>
                      <th scope="col">Date</th>
                      {report.columns.map((value) => (
                        <th scope="col" key={value}>
                          {value}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((row) => (
                      <tr key={row.id}>
                        <th scope="row">{row.label}</th>
                        <td>{row.date ? dayLabel(row.date) : "—"}</td>
                        {row.values.map((value, index) => (
                          <td key={index}>{inr(value)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No results in this period"
                description="Try a different date range or account filter."
              />
            )}
          </section>
          {!!insights.length && (
            <section className="panel event-section">
              <h2>Ledger insights</h2>
              {insights.map(({ label, amount }) => (
                <div className="event-data-row" key={label}>
                  <strong>{label}</strong>
                  <span>{inr(amount)}</span>
                </div>
              ))}
            </section>
          )}
        </article>
      ) : (
        <p role="alert" className="negative">
          Choose a valid date range with the start on or before the end.
        </p>
      )}
    </div>
  );
}
