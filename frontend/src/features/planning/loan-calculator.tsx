import { useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { dateOnly } from "@/features/financial/calculations";
import {
  dateSchema,
  rupeesToPaise,
  type Loan,
} from "@/features/financial/model";
import {
  amortization,
  loanEmi,
  type Installment,
} from "@/features/financial/planning-calculations";
import { dayLabel, inr } from "@/utils/format";

export function BalanceChart({
  rows,
}: {
  rows: { date: string; original?: number; closing: number }[];
}) {
  return (
    <div
      className="planning-chart"
      role="img"
      aria-label="Estimated outstanding principal over time"
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart
          data={rows}
          margin={{ top: 10, right: 16, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="date"
            tickFormatter={(date) => date.slice(0, 7)}
            minTickGap={38}
          />
          <YAxis width={81} tickFormatter={(value) => inr(value)} />
          <Tooltip
            formatter={(value) => inr(Number(value ?? 0))}
            labelFormatter={(value) => dayLabel(String(value))}
          />
          <Line
            type="monotone"
            name="Revised balance"
            dataKey="closing"
            stroke="#a48bfc"
            strokeWidth={2}
            dot={false}
          />
          {rows.some((row) => row.original !== undefined) && (
            <Line
              type="monotone"
              name="Original balance"
              dataKey="original"
              stroke="#65b6d0"
              strokeDasharray="4 3"
              dot={false}
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
export function InstallmentTable({ rows }: { rows: Installment[] }) {
  return (
    <div
      className="planning-table"
      tabIndex={0}
      role="region"
      aria-label="Amortization schedule"
    >
      <table>
        <thead>
          <tr>
            {[
              "Due date",
              "Installment",
              "Principal",
              "Interest",
              "Extra principal",
              "Closing principal",
            ].map((value) => (
              <th scope="col" key={value}>
                {value}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.date}>
              <th scope="row">{dayLabel(row.date)}</th>
              {[
                row.paid,
                row.principal,
                row.interest,
                row.prepayment,
                row.closing,
              ].map((value, index) => (
                <td key={index}>{inr(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
const totals = (rows: Installment[]) =>
  rows.reduce(
    (total, row) => ({
      interest: total.interest + row.interest,
      paid: total.paid + row.paid + row.prepayment,
    }),
    { interest: 0, paid: 0 },
  );
export function LoanCalculator({
  loan,
  outstanding,
}: {
  loan?: Loan;
  outstanding?: number;
}) {
  const [principal, setPrincipal] = useState(
      String((outstanding ?? 50000000) / 100),
    ),
    [rate, setRate] = useState(String((loan?.annualBps ?? 950) / 100));
  const [term, setTerm] = useState(String(loan?.months ?? 60)),
    [unit, setUnit] = useState("Months"),
    [fees, setFees] = useState(String((loan?.processingFee ?? 0) / 100));
  const [emi, setEmi] = useState(loan ? String(loan.emi / 100) : ""),
    [prepay, setPrepay] = useState("0"),
    [extra, setExtra] = useState("0"),
    [mode, setMode] = useState("Reduce tenure");
  const [simulate, setSimulate] = useState(false);
  const today = dateOnly(new Date());
  const [first, setFirst] = useState(
    loan?.firstDue && loan.firstDue >= today ? loan.firstDue : today,
  );
  const [prepayDate, setPrepayDate] = useState(today);
  const amount = rupeesToPaise(principal) ?? 0,
    annual = Math.round(Number(rate) * 100),
    count = Number(term) * (unit === "Years" ? 12 : 1);
  const valid =
    amount > 0 &&
    Number.isSafeInteger(annual) &&
    annual >= 0 &&
    annual <= 10000 &&
    Number.isInteger(count) &&
    count >= 1 &&
    count <= 600 &&
    dateSchema.safeParse(first).success &&
    (!simulate || dateSchema.safeParse(prepayDate).success);
  const calculated = valid ? loanEmi(amount, annual, count) : 0,
    standard = simulate ? rupeesToPaise(emi) || calculated : calculated;
  const original = valid
    ? amortization(amount, annual, standard, count, first, { finish: true })
    : [];
  const feeAmount = rupeesToPaise(fees) ?? 0,
    once = simulate ? (rupeesToPaise(prepay) ?? 0) : 0,
    additional = simulate ? (rupeesToPaise(extra) ?? 0) : 0;
  const at = original.findIndex((row) => row.date >= prepayDate);
  const recast = simulate && mode === "Reduce EMI" && at >= 0 && once > 0;
  const head = recast ? original.slice(0, at) : [];
  const opening = recast ? original[at].opening : amount;
  const revisedEmi = recast
    ? loanEmi(Math.max(0, opening - once), annual, count - at)
    : standard;
  const changed =
    valid && simulate
      ? [
          ...head,
          ...amortization(
            opening,
            annual,
            revisedEmi,
            recast ? count - at : count,
            recast ? original[at].date : first,
            {
              finish: true,
              extra: additional,
              prepayment: once,
              prepaymentDate: prepayDate,
            },
          ),
        ]
      : original;
  const before = totals(original),
    after = totals(changed);
  const chart = (simulate ? original : changed).map((row, index) => ({
    date: row.date,
    original: simulate ? row.closing : undefined,
    closing: changed[index]?.closing ?? 0,
  }));
  const inputs = [
    {
      label: "Outstanding principal in INR",
      value: principal,
      set: setPrincipal,
    },
    { label: "Annual interest rate (%)", value: rate, set: setRate },
    { label: "Tenure", value: term, set: setTerm },
    { label: "Processing fees in INR", value: fees, set: setFees },
  ];
  return (
    <section className="panel event-section finance-form">
      <h2>EMI and prepayment calculator</h2>
      <div className="segments phase3-tabs">
        <button
          type="button"
          aria-pressed={!simulate}
          onClick={() => setSimulate(false)}
        >
          EMI estimate
        </button>
        <button
          type="button"
          aria-pressed={simulate}
          onClick={() => setSimulate(true)}
        >
          Prepayment simulator
        </button>
      </div>
      <div className="finance-fields">
        {inputs.map(({ label, value, set }) => (
          <label key={label}>
            {label}
            <input
              value={value}
              inputMode="decimal"
              onChange={(e) => set(e.target.value)}
            />
          </label>
        ))}
        <label>
          Tenure unit
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option>Months</option>
            <option>Years</option>
          </select>
        </label>
        <label>
          First projected due date
          <input
            type="date"
            value={first}
            onChange={(e) => setFirst(e.target.value)}
          />
        </label>
        {simulate && (
          <>
            <label>
              Current EMI in INR
              <input
                inputMode="decimal"
                placeholder={String(calculated / 100)}
                value={emi}
                onChange={(e) => setEmi(e.target.value)}
              />
            </label>
            <label>
              One-time prepayment in INR
              <input
                inputMode="decimal"
                value={prepay}
                onChange={(e) => setPrepay(e.target.value)}
              />
            </label>
            <label>
              Prepayment date
              <input
                type="date"
                value={prepayDate}
                onChange={(e) => setPrepayDate(e.target.value)}
              />
            </label>
            <label>
              Additional monthly principal in INR
              <input
                inputMode="decimal"
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
              />
            </label>
            <label>
              Prepayment mode
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option>Reduce tenure</option>
                <option>Reduce EMI</option>
              </select>
            </label>
          </>
        )}
      </div>
      <p className="empty-text">
        Estimates use a constant monthly rate. A one-time prepayment applies at
        the next due date. Lender rounding, repricing and prepayment charges can
        change the result.
      </p>
      {valid ? (
        <>
          <div className="event-data-row">
            <strong>
              {simulate ? "Revised EMI" : "Estimated monthly EMI"}{" "}
              {inr(revisedEmi)}
            </strong>
            <span>
              Interest {inr(after.interest)} · Total repayment{" "}
              {inr(after.paid + feeAmount)} including fees
            </span>
          </div>
          {simulate && (
            <p>
              {changed.length} revised installments ·{" "}
              {inr(before.interest - after.interest)} estimated interest savings
              · Closes {dayLabel(changed.at(-1)?.date ?? first)}
            </p>
          )}
          <div className="goal">
            <strong>
              Principal {inr(amount)} · Interest {inr(after.interest)}
            </strong>
            <progress
              aria-label="Principal share of repayment"
              max={amount + after.interest}
              value={amount}
            />
          </div>
          <BalanceChart rows={chart} />
          <details>
            <summary>Show estimated amortization schedule</summary>
            <InstallmentTable rows={changed} />
          </details>
        </>
      ) : (
        <p role="alert">
          Enter a positive principal and a term of 1 to 600 months.
        </p>
      )}
    </section>
  );
}
