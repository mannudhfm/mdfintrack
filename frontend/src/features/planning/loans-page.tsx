import { nanoid } from "@reduxjs/toolkit";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAppSelector } from "@/app/store";
import { request, pathPart, usePlanningCommit } from "@/app/financial-actions";

import {
  EmptyState,
  PageHeader,
  SummaryCards,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import {
  dateOnly,
  indexById,
  monthRange,
} from "@/features/financial/calculations";
import {
  loanSchema,
  loanTypes,
  type Loan,
  type LoanPayment,
} from "@/features/financial/model";
import { isAsset } from "@/features/financial/planning-integrity";
import {
  amortization,
  loanObligations,
  loanOutstanding,
  monthlyInterest,
  scheduledLoanDates,
} from "@/features/financial/planning-calculations";
import { dayLabel, inr } from "@/utils/format";
import { field, paise } from "./helpers";
import { PlanningForm, PlanningMonth } from "./planning-ui";
import {
  eligibleLoanMatch,
  recordLoanPayment,
  reverseLoanPayment,
  saveLoan,
} from "./loan-commands";
import {
  BalanceChart,
  InstallmentTable,
  LoanCalculator,
} from "./loan-calculator";
import { csvText, downloadLocal } from "./report-data";

export function LoansPage() {
  const { loanId } = useParams();
  const data = useAppSelector((s) => s.financial.data),
    month = useAppSelector((s) => s.workspace.month),
    commit = usePlanningCommit();
  const [editor, setEditor] = useState<Loan | "new">(),
    [reversal, setReversal] = useState<LoanPayment>();
  const [payment, setPayment] = useState<{
    loan: Loan;
    kind: LoanPayment["kind"];
    due?: string;
    current?: LoanPayment;
  }>();
  const [match, setMatch] = useState("");
  const today = dateOnly(new Date()),
    loan = data.planning.loans.find(({ id }) => id === loanId);
  const listed = editor === "new" ? undefined : editor,
    accounts = indexById(data.accounts),
    txs = indexById(data.transactions);
  const expenses = data.categories.filter(
    (row) => row.type === "expense" && !row.archived,
  );
  const methods = data.accounts.filter((row) => isAsset(row) && !row.archived);
  const obligationRange = { from: "1900-01-01", to: "2200-12-31" };
  const obligations = loanObligations(data, obligationRange, today);
  const rows = data.planning.loans.map((row) => ({
    loan: row,
    outstanding: loanOutstanding(data, row),
    due: obligations.filter(({ loan }) => loan.id === row.id),
  }));
  const history = data.planning.loanPayments
    .filter((row) => !loanId || row.loanId === loanId)
    .sort((a, b) => b.date.localeCompare(a.date));
  const principalPaid = (history: LoanPayment[]) =>
    history
      .filter((row) => row.kind !== "Disbursement")
      .reduce(
        (sum, row) =>
          sum + (txs.get(row.principalId ?? "")?.amountInPaise ?? 0),
        0,
      );
  const interestPaid = (history: LoanPayment[]) =>
    history.reduce(
      (sum, row) => sum + (txs.get(row.interestId ?? "")?.amountInPaise ?? 0),
      0,
    );
  const period = monthRange(month),
    tracked = history.filter(
      (row) => row.date >= period.from && row.date <= period.to,
    );
  const selected = rows.find((row) => row.loan.id === loanId);
  const projection = selected?.due.length
    ? amortization(
        selected.outstanding,
        selected.loan.annualBps,
        selected.loan.emi,
        selected.due.length,
        selected.due[0].date,
        { finish: true },
      )
    : [];
  const paymentPrincipal =
    payment?.current && txs.get(payment.current.principalId ?? "");
  const paymentInterest =
    payment?.current && txs.get(payment.current.interestId ?? "");
  const paymentFee = payment?.current && txs.get(payment.current.feeId ?? "");
  const paymentDue = payment?.due ?? payment?.current?.due;
  const liability = listed && accounts.get(listed.liabilityId);
  const dueOptions =
    payment &&
    scheduledLoanDates(payment.loan).filter(
      (date) =>
        date >=
          (accounts.get(payment.loan.liabilityId)?.openingDate ??
            payment.loan.start) &&
        !history.some(
          (row) =>
            row.loanId === payment.loan.id &&
            row.due === date &&
            row.id !== payment.current?.id,
        ),
    );
  const estimatedInterest =
    payment?.kind === "EMI"
      ? Math.min(
          payment.loan.emi,
          monthlyInterest(
            loanOutstanding(data, payment.loan),
            payment.loan.annualBps,
          ),
        )
      : 0;
  const matching = data.transactions.filter((row) =>
    eligibleLoanMatch(data, row),
  );
  const matched = txs.get(match);
  function open(
    row: Loan,
    kind: LoanPayment["kind"],
    due?: string,
    current?: LoanPayment,
  ) {
    setMatch("");
    setPayment({ loan: row, kind, due, current });
  }
  function obligationsList(items: typeof obligations) {
    return items.length ? (
      items.slice(0, 12).map(({ loan, date, status }) => (
        <div className="event-data-row" key={loan.id + date}>
          <div className="finance-grow">
            <Link className="text-button" to={"/loans/" + loan.id}>
              {loan.name}
            </Link>
            <small>
              {dayLabel(date)} · {status}
            </small>
          </div>
          <strong>{inr(loan.emi)}</strong>
          <Button onClick={() => open(loan, "EMI", date)}>Record EMI</Button>
        </div>
      ))
    ) : (
      <p className="empty-text">No open installments.</p>
    );
  }
  if (loanId && !loan)
    return (
      <div className="finance-page">
        <EmptyState
          title="Loan unavailable"
          description="This loan record could not be found."
        />
        <Link to="/loans">Back to loans</Link>
      </div>
    );
  return (
    <div className="finance-page">
      <PageHeader
        title={loan?.name ?? "Loans & Debts"}
        description={
          loan
            ? "Review this liability, its recorded payments and estimated schedule."
            : "Track borrowed principal, upcoming installments, and the cost of borrowing."
        }
      >
        {loan ? (
          <>
            <Link className="button" to="/loans">
              All loans
            </Link>
            <Button variant="primary" onClick={() => setEditor(loan)}>
              Edit loan
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={() => setEditor("new")}>
            Add loan
          </Button>
        )}
      </PageHeader>
      <section className="panel event-section">
        <PlanningMonth />
      </section>
      <SummaryCards
        items={[
          {
            label: "Outstanding principal",
            value: inr(
              selected?.outstanding ??
                rows.reduce((sum, row) => sum + row.outstanding, 0),
            ),
          },
          {
            label: "Monthly EMI commitments",
            value: inr(
              (selected ? [selected] : rows)
                .filter((row) => row.due.length)
                .reduce((sum, row) => sum + row.loan.emi, 0),
            ),
          },
          {
            label: "Principal repaid this month",
            value: inr(principalPaid(tracked)),
          },
          {
            label: "Interest paid this month",
            value: inr(interestPaid(tracked)),
          },
        ]}
      />
      {!loan && (
        <section className="panel event-section">
          <h2>Tracked loans</h2>
          {rows.length ? (
            <div className="finance-card-grid">
              {rows.map(({ loan, outstanding, due }) => (
                <article className="panel finance-record" key={loan.id}>
                  <div className="finance-inline">
                    <h2 className="finance-grow">
                      <Link to={"/loans/" + loan.id}>{loan.name}</Link>
                    </h2>
                    <span className="finance-tag">{loan.status}</span>
                  </div>
                  <p>
                    {loan.lender} · {loan.type}
                  </p>
                  <strong>
                    {inr(outstanding)} outstanding of {inr(loan.principal)}
                  </strong>
                  <progress
                    max={loan.principal}
                    value={Math.max(0, loan.principal - outstanding)}
                    aria-label={loan.name + " principal reduction"}
                  />
                  <p>
                    {loan.annualBps / 100}% {loan.rateType.toLowerCase()} ·{" "}
                    {inr(loan.emi)} EMI · {due.length} open installments
                  </p>
                  <small>
                    {due[0]
                      ? "Next unresolved installment " + dayLabel(due[0].date)
                      : "No open installments"}
                  </small>
                  <Link className="text-button" to={"/loans/" + loan.id}>
                    View loan details
                  </Link>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              title="No loans yet"
              description="Add a loan using its opening outstanding principal and tracking date."
            />
          )}
        </section>
      )}
      {loan && (
        <section className="panel event-section">
          <h2>Loan terms</h2>
          <p>
            {loan.lender} · {loan.type} · {loan.status}
          </p>
          <p>
            {inr(loan.principal)} original principal ·{" "}
            {inr(accounts.get(loan.liabilityId)?.openingBalance ?? 0)} opening
            principal since{" "}
            {dayLabel(
              accounts.get(loan.liabilityId)?.openingDate ?? loan.start,
            )}
          </p>
          <p>
            {loan.annualBps / 100}% {loan.rateType.toLowerCase()} ·{" "}
            {loan.months} month schedule · {inr(loan.emi)} EMI ·{" "}
            {inr(loan.processingFee)} stated processing fee
          </p>
          {loan.notes && <p>{loan.notes}</p>}
          {loan.status === "Active" && (
            <div className="finance-actions">
              {(["Disbursement", "EMI", "Prepayment", "Fee"] as const).map(
                (kind) => (
                  <Button key={kind} onClick={() => open(loan, kind)}>
                    Record {kind === "EMI" ? "EMI" : kind.toLowerCase()}
                  </Button>
                ),
              )}
            </div>
          )}
        </section>
      )}
      <section className="panel event-section">
        <h2>Upcoming and overdue installments</h2>
        {obligationsList(selected?.due ?? obligations)}
      </section>
      {loan && (
        <>
          <section className="panel event-section">
            <h2>Payment and prepayment history</h2>
            {history.length ? (
              history.map((row) => (
                <div className="event-data-row" key={row.id}>
                  <div className="finance-grow">
                    <strong>
                      {row.kind} · {dayLabel(row.date)}
                    </strong>
                    <small>
                      {row.due
                        ? "Scheduled " + dayLabel(row.due)
                        : accounts.get(
                            txs.get(row.principalId ?? row.feeId ?? "")
                              ?.accountId ?? "",
                          )?.name}
                      {row.matchedExpense ? " · Matched ledger expense" : ""}
                    </small>
                  </div>
                  <span>
                    {inr(txs.get(row.principalId ?? "")?.amountInPaise ?? 0)}{" "}
                    principal ·{" "}
                    {inr(txs.get(row.interestId ?? "")?.amountInPaise ?? 0)}{" "}
                    interest ·{" "}
                    {inr(txs.get(row.feeId ?? "")?.amountInPaise ?? 0)} fees
                  </span>
                  <div className="finance-actions">
                    {!row.matchedExpense && (
                      <Button
                        onClick={() => open(loan, row.kind, row.due, row)}
                      >
                        Edit payment
                      </Button>
                    )}
                    <Button onClick={() => setReversal(row)}>
                      Reverse payment
                    </Button>
                  </div>
                </div>
              ))
            ) : (
              <p className="empty-text">No movements recorded for this loan.</p>
            )}
          </section>
          <section className="panel event-section">
            <h2>Estimated remaining amortization</h2>
            <p className="empty-text">
              Projected from tracked outstanding principal and the current rate.
              Check the lender statement for the actual split.
            </p>
            {projection.length ? (
              <>
                <div className="finance-actions">
                  <Button
                    onClick={() =>
                      downloadLocal(
                        "md-fintrack-amortization.csv",
                        csvText([
                          [
                            "Date",
                            "Estimated installment (INR)",
                            "Principal (INR)",
                            "Interest (INR)",
                            "Outstanding (INR)",
                          ],
                          ...projection.map((row) => [
                            row.date,
                            row.paid / 100,
                            row.principal / 100,
                            row.interest / 100,
                            row.closing / 100,
                          ]),
                        ]),
                        "text/csv;charset=utf-8",
                      )
                    }
                  >
                    Export schedule CSV
                  </Button>
                </div>
                <BalanceChart rows={projection} />
                <InstallmentTable rows={projection} />
              </>
            ) : (
              <p>No outstanding schedule to estimate.</p>
            )}
          </section>
        </>
      )}
      <LoanCalculator
        key={loanId ?? "all"}
        loan={loan}
        outstanding={selected?.outstanding}
      />
      {editor && (
        <PlanningForm
          title={listed ? "Edit loan" : "Add loan"}
          description="Use opening principal for an existing loan. For new borrowing, enter zero and record a disbursement when funds arrive."
          onClose={() => setEditor(undefined)}
          onSave={(f, revision) => {
            const parsed = loanSchema.safeParse({
              id: listed?.id ?? nanoid(),
              liabilityId: listed?.liabilityId ?? nanoid(),
              name: field(f, "name"),
              lender: field(f, "lender"),
              type: field(f, "type"),
              start: field(f, "start"),
              principal: paise(f, "principal"),
              annualBps: Math.round(Number(field(f, "rate")) * 100),
              rateType: field(f, "rateType"),
              months: Number(field(f, "months")),
              emi: paise(f, "emi"),
              firstDue: field(f, "due"),
              accountId: field(f, "account"),
              processingFee: paise(f, "fee"),
              notes: field(f, "notes"),
              status: field(f, "status"),
            });
            const balance = liability?.openingBalance ?? paise(f, "opening");
            if (!parsed.success || balance === null || balance < 0)
              return "Enter valid loan terms, amounts and dates.";
            const { id, liabilityId, ...terms } = parsed.data;
            void liabilityId;
            const openingDate =
              liability?.openingDate ?? field(f, "openingDate");
            return commit(
              request(
                listed ? "loans/" + pathPart(id) : "loans",
                listed ? "PATCH" : "POST",
                listed
                  ? terms
                  : { ...terms, openingBalance: balance, openingDate },
              ),
              (state) =>
                saveLoan(
                  state,
                  parsed.data,
                  balance,
                  liability?.openingDate ?? field(f, "openingDate"),
                ),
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
                defaultValue={listed?.name}
              />
            </label>
            <label>
              Lender
              <input
                name="lender"
                required
                maxLength={80}
                defaultValue={listed?.lender}
              />
            </label>
            <label>
              Loan type
              <select name="type" defaultValue={listed?.type}>
                {loanTypes.map((type) => (
                  <option key={type}>{type}</option>
                ))}
              </select>
            </label>
            <label>
              Original principal in INR
              <input
                name="principal"
                required
                inputMode="decimal"
                defaultValue={listed ? listed.principal / 100 : ""}
              />
            </label>
            <label>
              Opening outstanding principal in INR
              <input
                name="opening"
                required
                readOnly={Boolean(liability)}
                inputMode="decimal"
                defaultValue={(liability?.openingBalance ?? 0) / 100}
              />
            </label>
            <label>
              Opening balance date
              <input
                name="openingDate"
                required
                readOnly={Boolean(liability)}
                type="date"
                defaultValue={liability?.openingDate ?? today}
              />
            </label>
            <label>
              Loan start date
              <input
                name="start"
                required
                type="date"
                defaultValue={listed?.start ?? today}
              />
            </label>
            <label>
              First scheduled EMI date
              <input
                name="due"
                required
                type="date"
                defaultValue={listed?.firstDue ?? today}
              />
            </label>
            <label>
              Annual interest rate (%)
              <input
                name="rate"
                required
                type="number"
                min={0}
                max={100}
                step="0.01"
                defaultValue={(listed?.annualBps ?? 0) / 100}
              />
            </label>
            <label>
              Rate type
              <select name="rateType" defaultValue={listed?.rateType}>
                <option>Fixed</option>
                <option>Variable</option>
              </select>
            </label>
            <label>
              Tenure in months
              <input
                name="months"
                required
                type="number"
                min={1}
                max={600}
                defaultValue={listed?.months ?? 36}
              />
            </label>
            <label>
              EMI in INR
              <input
                name="emi"
                required
                inputMode="decimal"
                defaultValue={listed ? listed.emi / 100 : ""}
              />
            </label>
            <label>
              Default payment account
              <select
                name="account"
                required
                defaultValue={
                  listed?.accountId ?? data.planning.preferences.defaultAccount
                }
              >
                {data.accounts
                  .filter(
                    (row) =>
                      isAsset(row) &&
                      (!row.archived || row.id === listed?.accountId),
                  )
                  .map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Processing fees in INR
              <input
                name="fee"
                required
                inputMode="decimal"
                defaultValue={(listed?.processingFee ?? 0) / 100}
              />
            </label>
            <label>
              Status
              <select name="status" defaultValue={listed?.status}>
                <option>Active</option>
                <option>Closed</option>
                <option>Archived</option>
              </select>
            </label>
          </div>
          <label>
            Notes
            <textarea
              name="notes"
              maxLength={500}
              defaultValue={listed?.notes}
            />
          </label>
        </PlanningForm>
      )}
      {payment && (
        <PlanningForm
          title={
            (payment.current ? "Edit " : "Record ") +
            (payment.kind === "EMI" ? "EMI" : payment.kind.toLowerCase())
          }
          description="Confirm the actual principal, interest and fees from the lender before posting."
          onClose={() => setPayment(undefined)}
          label="Save payment"
          onSave={(f, revision) => {
            const amount = (name: string) =>
              field(f, name) ? (paise(f, name) ?? NaN) : 0;
            const route = "loans/" + pathPart(payment.loan.id) + "/payments";
            const body = {
              kind: payment.kind,
              due: field(f, "due") || undefined,
              date: field(f, "date"),
              accountId: field(f, "account"),
              principal: amount("principal"),
              interest: amount("interest"),
              fee: amount("fee"),
              categoryId: field(f, "category") || undefined,
              notes: field(f, "notes"),
              match: match || undefined,
            };
            return commit(
              request(
                payment.current
                  ? route + "/" + pathPart(payment.current.id)
                  : route,
                payment.current ? "PATCH" : "POST",
                body,
              ),
              (state) =>
                recordLoanPayment(state, {
                  ...body,
                  loanId: payment.loan.id,
                  current: payment.current?.id,
                }),
              revision,
            );
          }}
        >
          {!payment.current && payment.kind !== "Disbursement" && (
            <label>
              Match existing expense
              <select value={match} onChange={(e) => setMatch(e.target.value)}>
                <option value="">Create ledger entries</option>
                {matching.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.merchant} · {dayLabel(row.date)} ·{" "}
                    {inr(row.amountInPaise)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="finance-fields" key={match}>
            {payment.kind === "EMI" && (
              <label>
                Scheduled installment
                <select
                  name="due"
                  required
                  defaultValue={paymentDue ?? dueOptions?.[0]}
                >
                  {dueOptions?.map((date) => (
                    <option key={date} value={date}>
                      {dayLabel(date)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Posting date
              <input
                name="date"
                required
                type="date"
                defaultValue={matched?.date ?? payment.current?.date ?? today}
              />
            </label>
            <label>
              Asset account
              <select
                name="account"
                required
                defaultValue={
                  matched?.accountId ??
                  (payment.kind === "Disbursement" &&
                  paymentPrincipal?.type === "transfer"
                    ? paymentPrincipal.destinationAccountId
                    : (paymentPrincipal || paymentInterest || paymentFee)
                        ?.accountId) ??
                  payment.loan.accountId
                }
              >
                {methods.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {payment.kind !== "Fee" && (
              <label>
                Principal in INR
                <input
                  name="principal"
                  inputMode="decimal"
                  defaultValue={
                    paymentPrincipal
                      ? paymentPrincipal.amountInPaise / 100
                      : payment.kind === "EMI"
                        ? Math.min(
                            loanOutstanding(data, payment.loan),
                            payment.loan.emi - estimatedInterest,
                          ) / 100
                        : ""
                  }
                />
              </label>
            )}
            {payment.kind === "EMI" && (
              <label>
                Interest in INR
                <input
                  name="interest"
                  inputMode="decimal"
                  defaultValue={
                    (paymentInterest?.amountInPaise ?? estimatedInterest) / 100
                  }
                />
              </label>
            )}
            <label>
              Fees in INR
              <input
                name="fee"
                inputMode="decimal"
                defaultValue={(paymentFee?.amountInPaise ?? 0) / 100}
              />
            </label>
            <label>
              Charge category
              <select
                name="category"
                defaultValue={
                  paymentInterest?.type === "expense"
                    ? paymentInterest.categoryId
                    : paymentFee?.type === "expense"
                      ? paymentFee.categoryId
                      : "category-others"
                }
              >
                {expenses.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Notes
            <textarea
              name="notes"
              maxLength={500}
              defaultValue={
                (paymentPrincipal || paymentInterest || paymentFee)?.notes
              }
            />
          </label>
        </PlanningForm>
      )}
      {reversal && (
        <PlanningForm
          title="Reverse loan movement"
          description={
            reversal.matchedExpense
              ? "Restore the original expense and remove the additional split entries."
              : "Remove this payment and recalculate the loan from its remaining ledger entries."
          }
          onClose={() => setReversal(undefined)}
          label="Reverse payment"
          onSave={(_form, revision) =>
            commit(
              request(
                "loans/" +
                  pathPart(reversal.loanId) +
                  "/payments/" +
                  pathPart(reversal.id) +
                  "/reverse",
                "POST",
              ),
              (state) => reverseLoanPayment(state, reversal),
              revision,
            )
          }
        />
      )}
    </div>
  );
}
