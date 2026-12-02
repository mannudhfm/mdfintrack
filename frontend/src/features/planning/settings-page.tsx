import { useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { request, useRemoteWrite } from "@/app/financial-actions";
import { WorkspaceBackups } from "./workspace-backups";
import {
  setSidebar,
  setTheme,
  useAppDispatch,
  useAppSelector,
  useAppStore,
} from "@/app/store";
import { PageHeader } from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import {
  financialPreferencesSchema,
  reportPeriods,
  type Dataset,
  type FinancialPreferences,
} from "@/features/financial/model";
import type { ThemeChoice } from "@/features/theme/preferences";
import { dayLabel, monthLabel } from "@/utils/format";
import { checked, field } from "./helpers";
import { PlanningForm } from "./planning-ui";
import { downloadLocal } from "./report-data";
import { MAX_BACKUP_BYTES, readBackup, writeBackup } from "./backup";
import packageInfo from "../../../package.json";
import { pwaInstaller } from "@/features/theme/pwa-install";

const reminders = {
  budgets: "Budget warnings",
  recurring: "Upcoming recurring payments",
  overdue: "Overdue payments",
  emi: "Upcoming EMI payments",
  goals: "Savings goal reminders",
} satisfies Record<keyof FinancialPreferences["reminders"], string>;

function Preferences({ data }: { data: Dataset }) {
  const store = useAppStore();
  const remote = useRemoteWrite();
  const month = useAppSelector((state) => state.workspace.month);
  const [saved, setSaved] = useState(""),
    [error, setError] = useState("");
  const p = data.planning.preferences;
  return (
    <form
      className="panel event-section finance-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const parsed = financialPreferencesSchema.safeParse({
          currency: field(f, "currency"),
          dateFormat: field(f, "dateFormat"),
          yearStart: Number(field(f, "yearStart")),
          defaultAccount: field(f, "defaultAccount") || undefined,
          pageSize: Number(field(f, "pageSize")),
          reportPeriod: field(f, "reportPeriod"),
          budgetWarning: Number(field(f, "budgetWarning")),
          reminders: Object.fromEntries(
            Object.keys(reminders).map((key) => [key, checked(f, key)]),
          ),
        });
        const issue = parsed.success
          ? await (store.mode === "private"
              ? remote.save(
                  request("settings", "PATCH", {
                    month,
                    financial: {
                      ...parsed.data,
                      defaultAccount: parsed.data.defaultAccount ?? null,
                    },
                  }),
                )
              : store.commitPlanning((current) => ({
                  data: {
                    ...current,
                    planning: { ...current.planning, preferences: parsed.data },
                  },
                  message: "Financial preferences saved.",
                })))
          : "Enter valid preferences.";
        setError(issue ?? "");
        setSaved(issue ? "" : "Preferences saved.");
      }}
    >
      <h2>Financial preferences</h2>
      <div className="finance-fields">
        <label>
          INR display
          <select name="currency" defaultValue={p.currency}>
            <option value="Symbol">Currency symbol (₹)</option>
            <option value="Code">Currency code (INR)</option>
          </select>
        </label>
        <label>
          Date format
          <select name="dateFormat" defaultValue={p.dateFormat}>
            {["DD MMM YYYY", "DD/MM/YYYY", "YYYY-MM-DD"].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Financial year starts in
          <select name="yearStart" defaultValue={p.yearStart}>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {monthLabel("2026-" + String(i + 1).padStart(2, "0"), "MMMM")}
              </option>
            ))}
          </select>
        </label>
        <label>
          Default account
          <select name="defaultAccount" defaultValue={p.defaultAccount}>
            <option value="">First active account</option>
            {data.accounts
              .filter(
                (row) =>
                  row.type !== "loan" &&
                  (!row.archived || row.id === p.defaultAccount),
              )
              .map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Default transactions per page
          <select name="pageSize" defaultValue={p.pageSize}>
            {[10, 20, 50].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Default reporting period
          <select name="reportPeriod" defaultValue={p.reportPeriod}>
            {reportPeriods.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          New budget warning (%)
          <input
            name="budgetWarning"
            type="number"
            min={1}
            max={100}
            defaultValue={p.budgetWarning}
            required
          />
        </label>
      </div>
      <h2>In-app reminders</h2>
      <div className="finance-fields">
        {Object.entries(reminders).map(([key, label]) => (
          <label className="phase3-check" key={key}>
            <input
              type="checkbox"
              name={key}
              defaultChecked={p.reminders[key as keyof typeof reminders]}
            />
            {label}
          </label>
        ))}
      </div>
      {error && (
        <p role="alert" className="negative">
          {error}
        </p>
      )}
      {saved && <p className="positive">{saved}</p>}
      <div className="finance-actions">
        <Button type="submit" variant="primary" disabled={remote.pending}>
          {remote.pending ? "Saving…" : "Save preferences"}
        </Button>
      </div>
    </form>
  );
}

export function SettingsPage() {
  const data = useAppSelector((s) => s.financial.data),
    state = useAppSelector((s) => s.workspace),
    issue = useAppSelector((s) => s.financial.storageIssue);
  const dispatch = useAppDispatch(),
    store = useAppStore();
  const authenticated = store.mode === "private";
  const appearance = useRemoteWrite();
  const [appearanceStatus, setAppearanceStatus] = useState("");
  const [backup, setBackup] = useState<ReturnType<typeof readBackup>>(),
    [status, setStatus] = useState(""),
    [reading, setReading] = useState(false),
    [reset, setReset] = useState(false);
  const [install, setInstall] = useState(pwaInstaller.get());
  async function read(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setStatus("");
    setReading(true);
    try {
      if (
        !file.name.toLowerCase().endsWith(".json") ||
        file.size > MAX_BACKUP_BYTES
      )
        throw Error("Choose a JSON backup under 10 MB.");
      setBackup(readBackup(await file.text()));
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Could not read this backup.",
      );
    } finally {
      setReading(false);
    }
  }
  return (
    <div className="finance-page">
      <PageHeader
        title="Settings"
        description={
          authenticated
            ? "Manage workspace preferences, security, and backups."
            : "Customize MD FinTrack and manage the data stored in this browser."
        }
      >
        {authenticated && (
          <Button asChild>
            <Link to="/settings/security">Account and security</Link>
          </Button>
        )}
      </PageHeader>
      <section className="panel event-section finance-form">
        <h2>Appearance</h2>
        <div className="finance-fields">
          <label>
            Theme
            <select
              value={state.theme}
              onChange={(e) =>
                dispatch(setTheme(e.target.value as ThemeChoice))
              }
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
              <option value="system">System</option>
            </select>
          </label>
          <label>
            Desktop sidebar
            <select
              value={state.sidebar}
              onChange={(e) =>
                dispatch(setSidebar(e.target.value as typeof state.sidebar))
              }
            >
              <option value="expanded">Expanded</option>
              <option value="collapsed">Collapsed</option>
            </select>
          </label>
        </div>
        {authenticated && (
          <div className="finance-actions">
            <Button
              disabled={appearance.pending}
              onClick={async () => {
                const issue = await appearance.save(
                  request("settings", "PATCH", {
                    month: state.month,
                    appearance: { theme: state.theme, sidebar: state.sidebar },
                  }),
                );
                setAppearanceStatus(issue ?? "Appearance saved.");
              }}
            >
              {appearance.pending ? "Saving…" : "Save appearance"}
            </Button>
            {appearanceStatus && <span role="status">{appearanceStatus}</span>}
          </div>
        )}
      </section>
      <Preferences
        key={JSON.stringify(data.planning.preferences)}
        data={data}
      />
      {authenticated ? (
        <WorkspaceBackups />
      ) : (
        <section className="panel event-section finance-form">
          <h2>Backup and restore</h2>
          <p>
            JSON backups are unencrypted and can contain financial details. Keep
            exported copies somewhere private.
          </p>
          <div className="finance-actions">
            <Button
              onClick={() =>
                downloadLocal(
                  "md-fintrack-backup-" +
                    new Date().toISOString().slice(0, 10) +
                    ".json",
                  writeBackup(data, state.month, packageInfo.version),
                  "application/json;charset=utf-8",
                )
              }
            >
              Export JSON backup
            </Button>
          </div>
          <label>
            Choose backup to restore
            <input
              type="file"
              accept=".json,application/json"
              disabled={reading}
              onChange={(event) => void read(event)}
            />
          </label>
          {reading && <p role="status">Validating backup…</p>}
          {status && (
            <p role="alert" className="negative">
              {status}
            </p>
          )}
        </section>
      )}
      <section className="panel event-section">
        <h2>Application</h2>
        <div className="event-data-row">
          <strong>MD FinTrack</strong>
          <span>Version {packageInfo.version} · Phase 5</span>
        </div>
        {!authenticated && (
          <div className="event-data-row">
            <strong>Local demo storage</strong>
            <span>
              {issue
                ? "Browser storage needs attention"
                : "Active in this browser"}
            </span>
          </div>
        )}
        <div className="event-data-row">
          <strong>Install as an app</strong>
          <span>
            Use your browser’s Install or Add to Home Screen option when
            available.
          </span>
          {install && (
            <Button
              onClick={() => {
                void install.prompt();
                pwaInstaller.clear();
                setInstall(undefined);
              }}
            >
              Install MD FinTrack
            </Button>
          )}
        </div>
        {!authenticated && (
          <Button asChild>
            <a href="/">Open personal workspace</a>
          </Button>
        )}
      </section>
      {!authenticated && (
        <section className="panel event-section">
          <h2>Reset demo data</h2>
          <p>
            Replace all workspace financial records with the original MD
            FinTrack demo dataset.
          </p>
          <Button onClick={() => setReset(true)}>Reset demo data</Button>
        </section>
      )}
      {!authenticated && backup && (
        <PlanningForm
          title="Restore backup"
          description="Restoring replaces the entire current financial dataset. Export a copy of your current data before replacing it."
          label="Replace current data"
          onClose={() => setBackup(undefined)}
          onSave={() =>
            store.restoreFinancialData(backup.data, backup.month ?? state.month)
          }
        >
          <p>
            {backup.exportedAt
              ? "Backup exported " + dayLabel(backup.exportedAt.slice(0, 10))
              : "Legacy browser snapshot"}{" "}
            · Schema {backup.version}
          </p>
          <dl className="backup-summary">
            {[
              ["Transactions", backup.data.transactions.length],
              ["Accounts", backup.data.accounts.length],
              ["Events", backup.data.events.length],
              ["Monthly budgets", backup.data.planning.budgets.length],
              ["Savings goals", backup.data.planning.goals.length],
              ["Loans", backup.data.planning.loans.length],
            ].map(([label, count]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
        </PlanningForm>
      )}
      {!authenticated && reset && (
        <PlanningForm
          title="Reset demo data?"
          description="Resetting removes user-created financial data and restores the accounts, transactions, events, and planning examples. Export a backup to keep a copy."
          label="Reset demo data"
          onClose={() => setReset(false)}
          onSave={store.resetDemoData}
        />
      )}
    </div>
  );
}
