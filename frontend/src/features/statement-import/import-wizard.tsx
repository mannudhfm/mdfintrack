import { useEffect, useRef, useState, type ReactNode } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { FileUp, ShieldCheck } from "lucide-react";
import { Link, useBlocker, useBeforeUnload } from "react-router-dom";
import { useAppSelector } from "@/app/store";
import { financeApi, type ReviewResponse } from "@/app/finance-api";
import { apiError } from "@/app/api";
import { useWorkspaceData } from "@/app/workspace-context";
import type { SaveResult } from "@/app/financial-actions";
import {
  ConfirmAction,
  PageHeader,
  SummaryCards,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import {
  expenseAmount,
  indexById,
  originalExpense,
  summarizeLedger,
} from "@/features/financial/calculations";
import { inr } from "@/utils/format";
import {
  accountCompatible,
  duplicateStatus,
  makeReview,
  specIssue,
  toLedgerTransaction,
  type ImportRequest,
  type ReviewRow,
  type StatementContext,
} from "./import-review";
import { MerchantRules } from "./merchant-rules";
import { ReviewTable } from "./review-table";
import {
  demoExtractor,
  fixtures,
  institutions,
  validateFileMetadata,
  type Extraction,
  type StatementExtractor,
  type StatementSpec,
} from "./statement-fixtures";

const steps = [
  "Statement",
  "Extraction",
  "Classification",
  "Review",
  "Confirm",
  "Result",
] as const;

export function ImportWizard({
  commit,
  history,
  extractor = demoExtractor,
}: {
  commit: (request: ImportRequest, saved?: (id: string) => void) => SaveResult;
  history?: ReactNode;
  extractor?: StatementExtractor;
}) {
  const data = useAppSelector((state) => state.financial.data);
  const month = useAppSelector((state) => state.workspace.month);
  const authenticated = Boolean(useWorkspaceData());
  const [review] = financeApi.useReviewMutation();
  const [spec, setSpec] = useState<StatementSpec>(() => {
    const base = {
      institution: "SBI",
      accountId: "",
      period: month,
      type: "bank",
      fixture: "everyday",
    } as const;
    return {
      ...base,
      accountId:
        data.accounts.find((account) =>
          accountCompatible({ ...base, accountId: account.id }, data),
        )?.id ?? "",
    };
  });
  const [step, setStep] = useState(0);
  const [metadata, setMetadata] = useState("");
  const [dragged, setDragged] = useState(false);
  const [fileIssue, setFileIssue] = useState("");
  const [issue, setIssue] = useState("");
  const [context, setContext] = useState<StatementContext>();
  const [result, setResult] = useState<Extraction>();
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [rules, setRules] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [commitId, setCommitId] = useState<string>();
  const [processing, setProcessing] = useState(false);
  const busy = useRef(false);
  const extraction = useRef<AbortController | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const currentStep = useRef<HTMLLIElement>(null);
  const previousStep = useRef(0);
  const draftActive = (step > 0 && step < 5) || Boolean(context && step === 0);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      draftActive && currentLocation.pathname !== nextLocation.pathname,
  );
  useBeforeUnload((e) => {
    if (draftActive) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  useEffect(() => () => extraction.current?.abort(), []);
  useEffect(() => {
    if (step !== previousStep.current) {
      previousStep.current = step;
      currentStep.current?.focus();
    }
  }, [step]);

  function setFile(file?: File) {
    if (!file) return;
    const error = validateFileMetadata({ name: file.name, size: file.size });
    setFileIssue(error);
    setMetadata(
      error
        ? ""
        : file.name.split(".").at(-1)?.toUpperCase() +
            " · " +
            Math.ceil(file.size / 1024) +
            " KB",
    );
  }
  function update(next: StatementSpec) {
    setSpec(next);
    setIssue("");
  }
  function reset() {
    extraction.current?.abort();
    setStep(0);
    setRows([]);
    setContext(undefined);
    setResult(undefined);
    setIssue("");
    setDiscard(false);
    setCommitId(undefined);
    setMetadata("");
    setFileIssue("");
    setProcessing(false);
    busy.current = false;
  }
  async function start() {
    const error = specIssue(spec, data);
    if (error) {
      setIssue(error);
      return;
    }
    extraction.current?.abort();
    const controller = new AbortController();
    extraction.current = controller;
    setIssue("");
    setResult(undefined);
    setProcessing(true);
    setStep(1);
    let extracted: Extraction;
    let server: ReviewResponse | undefined;
    try {
      if (authenticated) {
        const reviewing = review(spec);
        const abort = () => reviewing.abort();
        controller.signal.addEventListener("abort", abort, { once: true });
        try {
          server = (await reviewing.unwrap()).data;
          extracted =
            server.state === "completed"
              ? {
                  state: "completed",
                  key: server.context.key,
                  name: server.context.name,
                  rows: server.rows,
                }
              : server;
        } finally {
          controller.signal.removeEventListener("abort", abort);
        }
      } else extracted = await extractor.extract(spec, controller.signal);
    } catch (error) {
      extracted = {
        state: "failed",
        message: authenticated
          ? apiError(error).message
          : "The demo extraction could not be completed. Retry or choose another fixture.",
      };
    }
    if (controller.signal.aborted) return;
    setProcessing(false);
    setResult(extracted);
    if (extracted.state === "completed") {
      const classified =
        server?.state === "completed"
          ? server
          : makeReview(extracted, spec, data);
      setContext(classified.context);
      setRows(classified.rows);
      setCommitId(nanoid());
    } else {
      setContext(undefined);
      setRows([]);
      setCommitId(undefined);
    }
  }
  const availableAccounts = data.accounts.filter((account) =>
    accountCompatible({ ...spec, accountId: account.id }, data),
  );
  const selected = rows.filter(({ selected }) => selected);
  const selectedTransactions = context
    ? selected.flatMap((row) => {
        const tx = toLedgerTransaction(
          row,
          context,
          row.rowId,
          "draft",
          "2026-01-01T00:00:00Z",
        );
        return tx ? [tx] : [];
      })
    : [];
  const index = indexById([...data.transactions, ...selectedTransactions]);
  const summary = summarizeLedger(selectedTransactions, index);
  const skipped = context
    ? rows.filter(
        (row) =>
          !row.selected &&
          duplicateStatus(row, context, data, rows).status !== "Unique",
      ).length
    : 0;
  async function confirm() {
    if (busy.current || !context || !commitId) return;
    busy.current = true;
    const saving = commit(
      {
        context,
        rows,
        batchId: commitId,
        importedAt: new Date().toISOString(),
      },
      setCommitId,
    );
    if (saving instanceof Promise) setProcessing(true);
    const error = saving instanceof Promise ? await saving : saving;
    setProcessing(false);
    if (error) {
      setIssue(error);
      busy.current = false;
      return;
    }
    setIssue("");
    setStep(5);
  }
  function move(next: number) {
    setStep(next);
    setIssue("");
  }

  return (
    <div className="finance-page">
      <PageHeader
        title="Statement Import"
        description="Review fictional statement movements before adding them to your ledger."
      >
        <span className="finance-tag demo-mode">
          <ShieldCheck size={15} />{" "}
          {authenticated ? "Synthetic fixtures" : "Demo Mode"}
        </span>
        <Button onClick={() => setRules(true)}>Manage rules</Button>
      </PageHeader>
      <ol className="import-steps" aria-label="Import progress">
        {steps.map((label, i) => (
          <li
            key={label}
            ref={step === i ? currentStep : undefined}
            tabIndex={-1}
            aria-current={step === i ? "step" : undefined}
            data-complete={i < step}
          >
            <span>{i + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      {step === 0 && (
        <section className="panel event-section">
          <div className="panel-header">
            <div>
              <h2>Choose a demo statement</h2>
              <p>
                Simulated extraction uses the selected fixture. PDF, CSV, and
                XLSX selection checks format and size only. Use fictional data.
              </p>
            </div>
          </div>
          <div className="finance-filter-fields">
            <label>
              Financial institution
              <select
                value={spec.institution}
                onChange={(e) =>
                  update({ ...spec, institution: e.target.value })
                }
              >
                {institutions.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label>
              Statement type
              <select
                value={spec.type}
                onChange={(e) => {
                  const next = {
                    ...spec,
                    type: e.target.value as StatementSpec["type"],
                  };
                  update({
                    ...next,
                    accountId:
                      data.accounts.find((account) =>
                        accountCompatible(
                          { ...next, accountId: account.id },
                          data,
                        ),
                      )?.id ?? "",
                  });
                }}
              >
                <option value="bank">Bank account statement</option>
                <option value="credit">Credit card statement</option>
              </select>
            </label>
            <label>
              Statement account
              <select
                value={spec.accountId}
                onChange={(e) => update({ ...spec, accountId: e.target.value })}
              >
                <option value="">Choose account</option>
                {availableAccounts.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Statement period
              <input
                type="month"
                value={spec.period}
                onChange={(e) => update({ ...spec, period: e.target.value })}
              />
            </label>
            <label>
              Demo fixture
              <select
                value={spec.fixture}
                onChange={(e) =>
                  update({
                    ...spec,
                    fixture: e.target.value as StatementSpec["fixture"],
                  })
                }
              >
                {Object.entries(fixtures).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div
            className="statement-drop"
            data-dragged={dragged}
            onDragOver={(e) => {
              e.preventDefault();
              setDragged(true);
            }}
            onDragLeave={() => setDragged(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragged(false);
              setFile(e.dataTransfer.files[0]);
            }}
          >
            <FileUp size={27} aria-hidden="true" />
            <strong>Drop a demo file here</strong>
            <small>
              PDF, CSV, or XLSX up to 10 MB. The file contents stay untouched.
            </small>
            <input
              ref={filePicker}
              aria-label="Select demo file"
              type="file"
              accept=".pdf,.csv,.xlsx"
              hidden
              onChange={(e) => {
                setFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button onClick={() => filePicker.current?.click()}>
              Browse files
            </Button>
            {metadata && (
              <p className="positive" role="status">
                {metadata} · metadata accepted
              </p>
            )}
          </div>
          {fileIssue && (
            <p className="negative" role="alert">
              {fileIssue}
            </p>
          )}
          <div className="finance-actions">
            <Button
              variant="primary"
              disabled={Boolean(context)}
              onClick={() => {
                setFileIssue("");
                void start();
              }}
            >
              Use demo statement
            </Button>
            {metadata && (
              <Button disabled={Boolean(context)} onClick={() => void start()}>
                Simulate selected file
              </Button>
            )}
            {context && (
              <Button onClick={() => move(3)}>Continue previous review</Button>
            )}
          </div>
        </section>
      )}
      {step === 1 && (
        <section className="panel event-section" aria-live="polite">
          <div className="panel-header">
            <div>
              <h2>Simulated extraction</h2>
              <p>
                {spec.institution} · {spec.period}
              </p>
            </div>
          </div>
          {processing ? (
            <>
              <progress aria-label="Fixture extraction in progress" />
              <p role="status">Generating fictional statement rows…</p>
            </>
          ) : (
            <p role={result?.state === "failed" ? "alert" : "status"}>
              {result?.state === "completed"
                ? "Extraction completed. " +
                  result.rows.length +
                  " rows available."
                : result?.message}
            </p>
          )}
          <div className="finance-actions">
            <Button
              onClick={() => {
                extraction.current?.abort();
                setProcessing(false);
                move(0);
              }}
            >
              Back
            </Button>
            {result?.state === "completed" && (
              <Button variant="primary" onClick={() => move(2)}>
                Continue to classification
              </Button>
            )}
            {result?.state === "failed" && (
              <Button onClick={() => void start()}>Retry extraction</Button>
            )}
          </div>
        </section>
      )}
      {step === 2 && context && (
        <section className="panel event-section">
          <div className="panel-header">
            <div>
              <h2>Transaction classification</h2>
              <p>
                Saved merchant rules preselect known matches. Review the other
                movements before including them.
              </p>
            </div>
          </div>
          <SummaryCards
            items={[
              "Matched rule",
              "Suggested category",
              "Needs review",
              "Uncategorized",
              "Reviewed",
            ].map((label) => ({
              label,
              value: rows.filter(({ classStatus }) => classStatus === label)
                .length,
            }))}
          />
          <div className="finance-actions">
            <Button onClick={() => move(1)}>Back</Button>
            <Button variant="primary" onClick={() => move(3)}>
              Review transactions
            </Button>
          </div>
        </section>
      )}
      {step === 3 && context && (
        <>
          <ReviewTable rows={rows} context={context} onChange={setRows} />
          <div className="finance-actions">
            <Button onClick={() => move(2)}>Back</Button>
            <Button
              variant="primary"
              disabled={!selected.length}
              onClick={() => move(4)}
            >
              Review confirmation
            </Button>
          </div>
        </>
      )}
      {step === 4 && context && (
        <section className="panel event-section">
          <div className="panel-header">
            <div>
              <h2>Confirm ledger import</h2>
              <p>
                {context.name} · {context.period}. The selected rows will be
                validated again before saving.
              </p>
            </div>
          </div>
          <SummaryCards
            items={[
              { label: "Selected rows", value: selected.length },
              { label: "Income", value: inr(summary.income) },
              { label: "Net expenses", value: inr(summary.expenses) },
              {
                label: "Transfers",
                value: inr(
                  selectedTransactions.reduce(
                    (sum, row) =>
                      sum + (row.type === "transfer" ? row.amountInPaise : 0),
                    0,
                  ),
                ),
              },
              {
                label: "Refunds",
                value: inr(
                  selectedTransactions.reduce(
                    (sum, row) =>
                      sum + (row.type === "refund" ? row.amountInPaise : 0),
                    0,
                  ),
                ),
              },
              {
                label: "Event-associated net expenses",
                value: inr(
                  selectedTransactions.reduce(
                    (sum, row) =>
                      sum +
                      (originalExpense(row, index)?.eventId
                        ? expenseAmount(row)
                        : 0),
                    0,
                  ),
                ),
              },
              { label: "Skipped duplicate rows", value: skipped },
            ]}
          />
          <div className="finance-actions">
            <Button onClick={() => move(3)}>Back to review</Button>
            <Button variant="primary" onClick={confirm} disabled={processing}>
              {processing ? "Saving import…" : "Confirm import"}
            </Button>
          </div>
        </section>
      )}
      {step === 5 && (
        <section className="panel event-section">
          <div className="panel-header">
            <div>
              <h2>Import complete</h2>
              <p>
                {selected.length} transactions saved · Batch {commitId}
              </p>
            </div>
          </div>
          <div className="finance-actions">
            <Button asChild variant="primary">
              <Link to={"/transactions?batch=" + commitId}>
                View imported transactions
              </Link>
            </Button>
            <Button onClick={reset}>Start another import</Button>
          </div>
        </section>
      )}
      {issue && (
        <p className="panel negative" role="alert">
          {issue}
        </p>
      )}
      {draftActive && (
        <div className="finance-actions">
          <Button variant="ghost" onClick={() => setDiscard(true)}>
            Discard draft
          </Button>
        </div>
      )}
      {history}
      {rules && <MerchantRules onClose={() => setRules(false)} />}
      {(discard || blocker.state === "blocked") && (
        <ConfirmAction
          title="Discard unfinished import?"
          description="Your current fixture and review changes will be discarded."
          label="Discard import"
          onClose={() => {
            setDiscard(false);
            blocker.reset?.();
          }}
          onConfirm={() => {
            reset();
            blocker.proceed?.();
          }}
        />
      )}
    </div>
  );
}
