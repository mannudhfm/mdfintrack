import { useState } from "react";
import { AccountForm } from "./account-form";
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
  summarizeAccount,
} from "@/features/financial/calculations";
import { accountLabels, type Account } from "@/features/financial/model";
import { dayLabel, inr } from "@/utils/format";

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
  const showBalances = !authenticated || positions.currentData !== undefined;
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
      {showBalances && (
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
      )}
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
      ) : showBalances ? (
        <div className="panel">
          <EmptyState
            title="No accounts yet"
            description="Add an account to start recording transactions."
          />
        </div>
      ) : null}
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
        <FinanceDialog
          title={form === "new" ? "Add account" : "Edit account"}
          description="Balances start from the opening amount and date you enter."
          onClose={() => setForm(null)}
        >
          <AccountForm
            current={form === "new" ? undefined : form}
            hasHistory={
              form !== "new" &&
              Boolean(
                balances.find(({ account }) => account.id === form.id)?.balance
                  .count,
              )
            }
            onClose={() => setForm(null)}
          />
        </FinanceDialog>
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
