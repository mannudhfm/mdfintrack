import { useState, type ChangeEvent } from "react";
import {
  financeApi,
  type BackupImpact,
  type BackupPreview,
} from "@/app/finance-api";
import { selectMonth, useAppDispatch } from "@/app/store";
import { apiError, type ApiEnvelope } from "@/app/api";
import { request, useRemoteWrite } from "@/app/financial-actions";
import { Button } from "@/components/ui/button";
import { STORAGE_KEY } from "@/features/financial/repository";
import { inr, monthLabel } from "@/utils/format";
import { MAX_BACKUP_BYTES, readBackup } from "./backup";
import { downloadLocal } from "./report-data";
import { PlanningForm } from "./planning-ui";

const labels: Record<string, string> = {
  accounts: "Accounts",
  categories: "Categories",
  subcategories: "Subcategories",
  transactions: "Transactions",
  events: "Events",
  eventAllocations: "Event allocations",
  vendors: "Vendors",
  contributions: "Contributions",
  merchantRules: "Merchant rules",
  importBatches: "Import batches",
  importRows: "Import rows",
  budgets: "Monthly budgets",
  categoryBudgets: "Category budgets",
  recurringItems: "Recurring items",
  occurrences: "Recurring occurrences",
  savingsGoals: "Savings goals",
  savingsAllocations: "Savings allocations",
  loans: "Loans",
  loanPayments: "Loan payments",
};
type Candidate = { mode: "migrate" | "restore"; backup: unknown; raw: string };
function candidate(mode: Candidate["mode"], raw: string): Candidate {
  readBackup(raw);
  return { mode, raw, backup: JSON.parse(raw.replace(/^\uFEFF/, "")) };
}
function browserSnapshot() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { data: candidate("migrate", raw), error: "" } : { error: "" };
  } catch {
    return { error: "The saved browser dataset could not be validated." };
  }
}
function saveFile(name: string, body: string) {
  downloadLocal(name, body, "application/json;charset=utf-8");
}
function Impact({ title, value }: { title: string; value: BackupImpact }) {
  return (
    <div>
      <h3>{title}</h3>
      <dl className="backup-summary">
        {Object.entries(value.counts).map(([key, total]) => (
          <div key={key}>
            <dt>{labels[key] ?? key}</dt>
            <dd>{total}</dd>
          </div>
        ))}
      </dl>
      <dl className="finance-facts">
        <div>
          <dt>Income</dt>
          <dd>{inr(value.totals.income)}</dd>
        </div>
        <div>
          <dt>Regular expenses</dt>
          <dd>{inr(value.totals.regular)}</dd>
        </div>
        <div>
          <dt>Event expenses</dt>
          <dd>{inr(value.totals.event)}</dd>
        </div>
        <div>
          <dt>Total expenses</dt>
          <dd>{inr(value.totals.expenses)}</dd>
        </div>
        <div>
          <dt>Surplus</dt>
          <dd>{inr(value.totals.surplus)}</dd>
        </div>
        <div>
          <dt>Planned budget</dt>
          <dd>{inr(value.planned)}</dd>
        </div>
        <div>
          <dt>Budget remaining</dt>
          <dd>{inr(value.remaining)}</dd>
        </div>
      </dl>
    </div>
  );
}
export function WorkspaceBackups() {
  const dispatch = useAppDispatch();
  const [browser] = useState(browserSnapshot);
  const [selected, setSelected] = useState<Candidate>();
  const [preview, setPreview] = useState<ApiEnvelope<BackupPreview>>();
  const [status, setStatus] = useState(""),
    [problem, setProblem] = useState(""),
    [reading, setReading] = useState(false);
  const [review, reviewState] = financeApi.usePreviewBackupMutation();
  const [download, exporting] = financeApi.useExportBackupMutation();
  const [authenticate] = financeApi.useReauthenticateMutation();
  const remote = useRemoteWrite();
  const stamp = () => new Date().toISOString().slice(0, 10);
  async function inspect(value: Candidate) {
    setSelected(value);
    setProblem("");
    setStatus("");
    setPreview(undefined);
    try {
      setPreview(
        await review({ mode: value.mode, backup: value.backup }).unwrap(),
      );
    } catch (error) {
      setProblem(apiError(error).message);
    }
  }
  async function read(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setSelected(undefined);
    setPreview(undefined);
    setStatus("");
    setProblem("");
    setReading(true);
    try {
      if (
        file.size > MAX_BACKUP_BYTES ||
        !file.name.toLowerCase().endsWith(".json")
      )
        throw Error("Choose a JSON backup up to 10 MiB.");
      setSelected(candidate("restore", await file.text()));
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : "Could not read the backup.",
      );
    } finally {
      setReading(false);
    }
  }
  async function exportWorkspace() {
    setProblem("");
    try {
      const result = await download().unwrap();
      const content = JSON.stringify(result.data);
      saveFile("md-fintrack-workspace-" + stamp() + ".json", content);
      setStatus(
        new Blob([content]).size <= MAX_BACKUP_BYTES
          ? "Workspace backup downloaded."
          : "Backup downloaded. It exceeds the 10 MiB browser restore limit. Use PostgreSQL archive recovery for a workspace of this size.",
      );
    } catch (error) {
      setProblem(apiError(error).message);
    }
  }
  const reviewed = preview?.data;
  return (
    <section className="panel event-section finance-form">
      <h2>Workspace data</h2>
      <p>
        Backups contain unencrypted financial information. Store downloaded
        copies privately. In-app restore supports JSON backups up to 10 MiB.
      </p>
      <div className="finance-actions">
        <Button
          onClick={() => void exportWorkspace()}
          disabled={exporting.isLoading}
        >
          {exporting.isLoading ? "Exporting…" : "Export workspace backup"}
        </Button>
        <Button asChild>
          <a href="/demo">Explore demo</a>
        </Button>
      </div>
      <h3>Migrate browser data</h3>
      <p>
        Move the saved browser dataset into an eligible empty workspace. The
        browser copy stays available.
      </p>
      {browser.data ? (
        <div className="finance-actions">
          <Button
            disabled={reviewState.isLoading}
            onClick={() => {
              if (browser.data) void inspect(browser.data);
            }}
          >
            Preview browser migration
          </Button>
          <Button
            onClick={() => {
              if (browser.data)
                saveFile(
                  "md-fintrack-browser-" + stamp() + ".json",
                  browser.data.raw,
                );
            }}
          >
            Download browser backup
          </Button>
        </div>
      ) : (
        <p className="empty-text">
          {browser.error ||
            "No saved browser dataset was found on this device."}
        </p>
      )}
      <h3>Restore from backup</h3>
      <label>
        Choose backup file
        <input
          type="file"
          accept=".json,application/json"
          onChange={(e) => void read(e)}
          disabled={reading || reviewState.isLoading}
        />
      </label>
      {selected?.mode === "restore" && !preview && (
        <Button
          disabled={reviewState.isLoading}
          onClick={() => void inspect(selected)}
        >
          Preview workspace replacement
        </Button>
      )}
      {(reading || reviewState.isLoading) && (
        <p role="status">Validating the backup…</p>
      )}
      {status && (
        <p role="status" className="positive">
          {status}
        </p>
      )}
      {problem && (
        <p role="alert" className="negative">
          {problem}
        </p>
      )}
      {selected && reviewed && preview && (
        <PlanningForm
          title={
            reviewed.mode === "migrate"
              ? "Confirm browser migration"
              : "Review workspace restore"
          }
          description={
            "Destination " +
            reviewed.destination +
            " · " +
            monthLabel(reviewed.month)
          }
          label={
            reviewed.mode === "migrate"
              ? "Migrate browser data"
              : "Replace workspace data"
          }
          onClose={() => {
            setPreview(undefined);
            setSelected(undefined);
          }}
          onSave={async (form) => {
            if (!reviewed.eligible)
              return "This workspace already has financial records. Browser migration requires an empty workspace.";
            if (reviewed.mode === "restore") {
              const currentPassword = form.get("currentPassword");
              if (typeof currentPassword !== "string" || !currentPassword)
                return "Enter your current password.";
              try {
                await authenticate({ currentPassword }).unwrap();
              } catch (error) {
                return apiError(error).message;
              }
            }
            return remote.save(
              request("workspace/data/" + reviewed.mode, "POST", {
                backup: selected.backup,
                fingerprint: reviewed.fingerprint,
              }),
              preview.revision,
              reviewed.mode + ":" + reviewed.fingerprint,
              (receipt) => {
                dispatch(selectMonth(reviewed.month));
                setStatus(receipt.message);
              },
            );
          }}
        >
          <Impact title="Incoming backup" value={reviewed.incoming} />
          <Impact title="Current workspace" value={reviewed.current} />
          {reviewed.previouslyMigrated && reviewed.mode === "migrate" && (
            <p role="status">This browser dataset was already migrated.</p>
          )}
          {!reviewed.eligible && (
            <p role="alert">
              This workspace is ineligible for browser migration.
            </p>
          )}
          {reviewed.mode === "restore" && (
            <>
              <p>
                Confirming replaces all financial data currently in this
                workspace.
              </p>
              <label>
                Current password
                <input
                  name="currentPassword"
                  type="password"
                  autoComplete="current-password"
                  required
                />
              </label>
            </>
          )}
        </PlanningForm>
      )}
    </section>
  );
}
