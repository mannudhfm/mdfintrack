import { useState, type FormEvent } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { useAppSelector, useFinancialCommand } from "@/app/store";
import { financeApi } from "@/app/finance-api";
import { apiError } from "@/app/api";
import { useWorkspaceData } from "@/app/workspace-context";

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
import {
  affectsAccount,
  dateOnly,
  summarizeAccount,
} from "@/features/financial/calculations";
import {
  accountLabels,
  accountSchema,
  accountTypes,
  iconNames,
  palette,
  rupeesToPaise,
  type Account,
  type AccountType,
} from "@/features/financial/model";
import { dayLabel, inr } from "@/utils/format";

function AccountForm({
  current,
  onClose,
}: {
  current?: Account;
  onClose: () => void;
}) {
  const rows = useAppSelector((state) => state.financial.data.transactions);
  const run = useFinancialCommand(true);
  const [type, setType] = useState<AccountType>(current?.type ?? "bank");
  const [error, setError] = useState("");
  const hasHistory = Boolean(
    current && rows.some((row) => affectsAccount(row, current.id)),
  );
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? "").trim();
    const billingDay = value("billingDay");
    const dueDay = value("dueDay");
    const data = accountSchema.safeParse({
      id: current?.id ?? nanoid(),
      name: value("name"),
      type,
      institution: value("institution"),
      openingBalance: rupeesToPaise(value("opening"), type !== "credit"),
      openingDate: value("date"),
      lastFour: value("lastFour"),
      notes: value("notes"),
      icon: value("icon"),
      color: value("color"),
      archived: current?.archived ?? false,
      ...(type === "credit"
        ? {
            creditLimit: rupeesToPaise(value("limit")),
            billingDay: billingDay ? Number(billingDay) : undefined,
            dueDay: dueDay ? Number(dueDay) : undefined,
          }
        : {}),
    });
    if (!data.success) {
      setError(
        "Check the account name, date, monetary amounts and optional card details.",
      );
      return;
    }
    const saving = run({ kind: "save-account", account: data.data });
    const issue = saving instanceof Promise ? await saving : saving;
    if (issue) setError(issue);
    else onClose();
  }
  return (
    <FinanceDialog
      title={current ? "Edit account" : "Add account"}
      description="Use fictional account details. Balances update as transactions are recorded."
      onClose={onClose}
    >
      <form className="finance-form" onSubmit={save}>
        <div className="finance-fields">
          <label>
            Account name
            <input
              name="name"
              defaultValue={current?.name}
              maxLength={80}
              required
            />
          </label>
          <label>
            Account type
            <select
              value={type}
              disabled={hasHistory}
              onChange={(e) => setType(e.target.value as AccountType)}
            >
              {accountTypes
                .filter((key) => key !== "loan")
                .map((key) => (
                  <option value={key} key={key}>
                    {accountLabels[key]}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Institution
            <input
              name="institution"
              defaultValue={current?.institution}
              maxLength={80}
            />
          </label>
          <label>
            Last four digits
            <input
              name="lastFour"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              defaultValue={current?.lastFour}
            />
          </label>
          <label>
            {type === "credit" ? "Opening outstanding" : "Opening balance"}
            <input
              name="opening"
              inputMode="decimal"
              defaultValue={(current?.openingBalance ?? 0) / 100}
              readOnly={hasHistory}
              required
            />
          </label>
          <label>
            Opening balance date
            <input
              name="date"
              type="date"
              defaultValue={current?.openingDate ?? dateOnly(new Date())}
              readOnly={hasHistory}
              required
            />
          </label>
          <label>
            Icon
            <select name="icon" defaultValue={current?.icon ?? "wallet"}>
              {iconNames.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            Color
            <input
              name="color"
              type="color"
              defaultValue={current?.color ?? palette[2]}
            />
          </label>
          {type === "credit" && (
            <>
              <label>
                Credit limit
                <input
                  name="limit"
                  inputMode="decimal"
                  defaultValue={
                    current?.creditLimit ? current.creditLimit / 100 : ""
                  }
                  required
                />
              </label>
              <label>
                Billing day
                <input
                  name="billingDay"
                  type="number"
                  min={1}
                  max={31}
                  defaultValue={current?.billingDay}
                />
              </label>
              <label>
                Payment due day
                <input
                  name="dueDay"
                  type="number"
                  min={1}
                  max={31}
                  defaultValue={current?.dueDay}
                />
              </label>
            </>
          )}
        </div>
        {hasHistory && (
          <p className="empty-text">
            Account type and opening details are fixed while this account has
            transaction history.
          </p>
        )}
        <label>
          Notes
          <textarea
            name="notes"
            rows={2}
            defaultValue={current?.notes}
            maxLength={500}
          />
        </label>
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={run.pending}>
            Save account
          </Button>
        </div>
      </form>
    </FinanceDialog>
  );
}

export function AccountsPage() {
  const { accounts, transactions } = useAppSelector(
    (state) => state.financial.data,
  );
  const run = useFinancialCommand();
  const authenticated = Boolean(useWorkspaceData());
  const positions = financeApi.useAccountPositionsQuery(undefined, {
    skip: !authenticated,
  });
  const [form, setForm] = useState<Account | "new" | null>(null);
  const [details, setDetails] = useState<string>();
  const [archive, setArchive] = useState<Account | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const history = financeApi.useAccountHistoryQuery(
    { id: details ?? "", page: historyPage },
    { skip: !authenticated || !details },
  );
  const balances = (
    authenticated
      ? (positions.currentData?.data ?? [])
      : accounts.map((account) => ({
          account,
          balance: summarizeAccount(account, transactions),
        }))
  ).filter(({ account }) => account.type !== "loan");
  const active = balances.filter(({ account }) => !account.archived);
  const cash = active.reduce(
    (sum, { account, balance }) =>
      sum + (account.type === "credit" ? 0 : balance.position),
    0,
  );
  const outstanding = active.reduce(
    (sum, { balance }) => sum + balance.outstanding,
    0,
  );
  const net = active.reduce((sum, { balance }) => sum + balance.position, 0);
  const opened = balances.find(({ account }) => account.id === details);
  return (
    <div className="finance-page">
      <PageHeader
        title="Accounts"
        description="Track available balances, credit, and account movements."
      >
        <Button variant="primary" onClick={() => setForm("new")}>
          <Plus size={17} /> Add account
        </Button>
      </PageHeader>
      {authenticated && positions.isFetching && (
        <p role="status">Loading account balances…</p>
      )}
      {positions.isError && (
        <p role="alert">
          {apiError(positions.error).message}{" "}
          <Button onClick={() => void positions.refetch()}>Retry</Button>
        </p>
      )}
      <SummaryCards
        items={[
          { label: "Available cash and bank", value: inr(cash) },
          {
            label: "Credit card outstanding",
            value: inr(outstanding),
            tone: "negative",
          },
          { label: "Net tracked balance", value: inr(net) },
          { label: "Active accounts", value: active.length },
        ]}
      />
      {balances.length ? (
        <div className="finance-card-grid">
          {balances.map(({ account, balance }) => {
            const limit = account.creditLimit ?? 0;
            return (
              <article className="panel finance-record" key={account.id}>
                <div className="finance-inline">
                  <FinanceIcon icon={account.icon} color={account.color} />
                  <div className="finance-grow">
                    <h2>{account.name}</h2>
                    <p>
                      {accountLabels[account.type]}
                      {account.institution ? " · " + account.institution : ""}
                      {account.lastFour ? " · •••• " + account.lastFour : ""}
                    </p>
                  </div>
                  {account.archived && (
                    <span className="finance-tag">Archived</span>
                  )}
                </div>
                <div className="finance-balance">
                  <strong>
                    {inr(
                      account.type === "credit"
                        ? balance.outstanding
                        : balance.position,
                    )}
                  </strong>
                  <small>
                    {account.type === "credit"
                      ? "Outstanding"
                      : "Current balance"}{" "}
                    · {balance.count} transactions
                  </small>
                </div>
                {account.type === "credit" && (
                  <dl className="finance-facts">
                    <div>
                      <dt>Credit limit</dt>
                      <dd>{inr(limit)}</dd>
                    </div>
                    <div>
                      <dt>Available credit</dt>
                      <dd>{inr(Math.max(0, limit + balance.position))}</dd>
                    </div>
                    <div>
                      <dt>Utilization</dt>
                      <dd>
                        {limit
                          ? Math.round((100 * balance.outstanding) / limit)
                          : 0}
                        %
                      </dd>
                    </div>
                    <div>
                      <dt>Billing / due day</dt>
                      <dd>
                        {account.billingDay ?? "—"} / {account.dueDay ?? "—"}
                      </dd>
                    </div>
                  </dl>
                )}
                <div className="finance-actions">
                  <Button
                    onClick={() => {
                      setDetails(account.id);
                      setHistoryPage(1);
                    }}
                  >
                    Details
                  </Button>
                  <Button onClick={() => setForm(account)}>Edit</Button>
                  <Button asChild variant="ghost">
                    <Link
                      to={
                        "/transactions?account=" +
                        encodeURIComponent(account.id)
                      }
                    >
                      View transactions
                    </Link>
                  </Button>
                  {(account.archived || balance.count === 0) && (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        account.archived
                          ? run({
                              kind: "save-account",
                              account: { ...account, archived: false },
                            })
                          : setArchive(account)
                      }
                    >
                      {account.archived ? "Restore" : "Archive"}
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="panel">
          <EmptyState
            title="No accounts yet"
            description="Add an account to start recording transactions."
          />
        </div>
      )}
      {!authenticated && (
        <section className="panel finance-demo">
          <div>
            <h2>Browser demo data</h2>
            <p>
              Financial changes are stored in this browser. Use fictional
              information only.
            </p>
          </div>
          <Button asChild>
            <Link to="/settings">Manage demo data in Settings</Link>
          </Button>
        </section>
      )}
      {opened && !form && (
        <FinanceDialog
          drawer
          title={opened.account.name}
          description={accountLabels[opened.account.type] + " account details"}
          onClose={() => setDetails(undefined)}
        >
          <dl className="finance-facts">
            <div>
              <dt>
                {opened.account.type === "credit"
                  ? "Outstanding"
                  : "Current balance"}
              </dt>
              <dd>
                {inr(
                  opened.account.type === "credit"
                    ? opened.balance.outstanding
                    : opened.balance.position,
                )}
              </dd>
            </div>
            <div>
              <dt>
                {opened.account.type === "credit"
                  ? "Opening outstanding"
                  : "Opening balance"}
              </dt>
              <dd>{inr(opened.account.openingBalance)}</dd>
            </div>
            <div>
              <dt>Opening date</dt>
              <dd>{dayLabel(opened.account.openingDate)}</dd>
            </div>
            <div>
              <dt>Total inflows</dt>
              <dd>{inr(opened.balance.inflows)}</dd>
            </div>
            <div>
              <dt>Total outflows</dt>
              <dd>{inr(opened.balance.outflows)}</dd>
            </div>
            <div>
              <dt>Transactions</dt>
              <dd>{opened.balance.count}</dd>
            </div>
          </dl>
          {opened.account.notes && <p>{opened.account.notes}</p>}
          <div className="finance-actions">
            <Button onClick={() => setForm(opened.account)}>
              Edit account
            </Button>
            {!opened.account.archived && (
              <>
                <Button asChild variant="primary">
                  <Link
                    to={
                      "/transactions?add=expense&account=" +
                      encodeURIComponent(opened.account.id)
                    }
                  >
                    Add transaction
                  </Link>
                </Button>
                <Button asChild>
                  <Link
                    to={
                      "/transactions?add=transfer&account=" +
                      encodeURIComponent(opened.account.id)
                    }
                  >
                    Transfer money
                  </Link>
                </Button>
              </>
            )}
          </div>
          <h3>Recent activity</h3>
          {history.isFetching && <p role="status">Loading history…</p>}
          {history.isError && (
            <p role="alert">{apiError(history.error).message}</p>
          )}
          <TransactionList
            rows={
              authenticated
                ? (history.currentData?.data.items ?? [])
                : transactions
                    .filter((row) => affectsAccount(row, opened.account.id))
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .slice(0, 8)
            }
          />
          {authenticated && (
            <div className="finance-inline">
              <Button
                disabled={historyPage === 1}
                onClick={() => setHistoryPage(historyPage - 1)}
              >
                Previous
              </Button>
              <Button
                disabled={
                  historyPage >=
                  (history.currentData?.data.pagination.totalPages ?? 1)
                }
                onClick={() => setHistoryPage(historyPage + 1)}
              >
                Next
              </Button>
            </div>
          )}
          <Button asChild>
            <Link
              to={
                "/transactions?account=" + encodeURIComponent(opened.account.id)
              }
            >
              View full history
            </Link>
          </Button>
        </FinanceDialog>
      )}
      {form && (
        <AccountForm
          current={form === "new" ? undefined : form}
          onClose={() => setForm(null)}
        />
      )}
      {archive && (
        <ConfirmAction
          title={"Archive " + archive.name + "?"}
          description="The account will be hidden from new transaction forms. You can restore it later."
          label="Archive account"
          onClose={() => setArchive(null)}
          onConfirm={async () => {
            if (
              !(await run({
                kind: "save-account",
                account: { ...archive, archived: true },
              }))
            )
              setArchive(null);
          }}
        />
      )}
    </div>
  );
}
