import { useEffect, useRef, useState, type ReactNode } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { FileUp, ShieldCheck } from "lucide-react";
import { Link, useBlocker, useBeforeUnload } from "react-router-dom";
import { useAppSelector, useAppStore } from "@/app/store";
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
  duplicateChecker,
  makeReview,
  rowIssue,
  specIssue,
  toLedgerTransaction,
  type ImportRequest,
  type ReviewRow,
  type StatementContext,
} from "./import-review";
import { MerchantRules } from "./merchant-rules";
import { ReviewTable } from "./review-table";
import { ExtractionIssues, MappingForm } from "./file-mapping";
import {
  STATEMENT_MAX_BYTES,
  type ExtractionSummary,
  type PdfJobStatus,
  type StatementFormat,
  type StatementMapping,
  type UploadPreview,
} from "./upload-contract";
import { cancelPdf, pdfStatus, unlockPdf, uploadPdf } from "./pdf-request";
import { PdfPasswordDialog } from "./pdf-password-dialog";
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
  const workspace = useWorkspaceData();
  const store = useAppStore();
  const authenticated = Boolean(workspace);
  const [review] = financeApi.useReviewMutation();
  const [upload] = financeApi.useUploadStatementMutation();
  const [reviewFile] = financeApi.useReviewStatementMutation();
  const [discardFile] = financeApi.useDiscardStatementMutation();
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
  const [real, setReal] = useState(false);
  const [file, setSelectedFile] = useState<{
    body: File;
    format: StatementFormat;
  }>();
  const [uploaded, setUploaded] = useState<UploadPreview>();
  const [mapping, setMapping] = useState<StatementMapping>();
  const [fileSummary, setFileSummary] = useState<ExtractionSummary>();
  const [acknowledgeIssues, setAcknowledgeIssues] = useState(false);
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
  const [pdf, setPdf] = useState<PdfJobStatus>();
  const [passwordIssue, setPasswordIssue] = useState("");
  const pdfId = useRef<string | undefined>(undefined);
  const busy = useRef(false);
  const extraction = useRef<AbortController | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const currentStep = useRef<HTMLLIElement>(null);
  const previousStep = useRef(0);
  const draftActive =
    (step > 0 && step < 5) || Boolean((context || uploaded) && step === 0);
  const previewStale =
    context?.previewRevision !== undefined &&
    workspace !== undefined &&
    context.previewRevision !== workspace.revision;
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
  useEffect(
    () => () => {
      extraction.current?.abort();
      if (pdfId.current) void cancelPdf(store, pdfId.current);
    },
    [store],
  );
  useEffect(() => {
    if (step !== previousStep.current) {
      previousStep.current = step;
      currentStep.current?.focus();
    }
  }, [step]);

  function setFile(file?: File) {
    if (!file) return;
    const format = file.name.split(".").at(-1)?.toLowerCase();
    const error = real
      ? format !== "csv" && format !== "xlsx" && format !== "pdf"
        ? "Choose a PDF, CSV, or XLSX statement."
        : file.size === 0
          ? "The selected file is empty."
          : file.size > STATEMENT_MAX_BYTES
            ? "The selected file exceeds 4 MiB."
            : ""
      : validateFileMetadata({ name: file.name, size: file.size });
    setSelectedFile(
      real &&
        !error &&
        (format === "csv" || format === "xlsx" || format === "pdf")
        ? { body: file, format }
        : undefined,
    );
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
    if (pdfId.current) void cancelPdf(store, pdfId.current);
    else if (uploaded && authenticated) void discardFile(uploaded.uploadId);
    pdfId.current = undefined;
    setPdf(undefined);
    setPasswordIssue("");
    setSelectedFile(undefined);
    setUploaded(undefined);
    setMapping(undefined);
    setFileSummary(undefined);
    setAcknowledgeIssues(false);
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
  async function trackPdf(initial: PdfJobStatus, signal: AbortSignal) {
    let status = initial;
    pdfId.current = initial.id;
    while (!signal.aborted) {
      setPdf(status);
      if (status.state === "ready") {
        setUploaded(status.preview);
        setMapping(status.preview.sheets[0]?.mapping);
        setSelectedFile(undefined);
        return;
      }
      if (status.state === "failed") {
        setResult({ state: "failed", message: status.issue });
        return;
      }
      if (status.state === "password") return;
      await new Promise<void>((resolve) => window.setTimeout(resolve, 550));
      if (signal.aborted) return;
      status = await pdfStatus(store, initial.id, signal);
    }
    void cancelPdf(store, initial.id);
  }
  async function submitPdfPassword(password: string) {
    const signal = extraction.current?.signal;
    const id = pdfId.current;
    if (!id || !signal || processing) return;
    setPasswordIssue("");
    setProcessing(true);
    let unlocked = false;
    try {
      const status = await unlockPdf(store, id, password, signal);
      unlocked = true;
      await trackPdf(status, signal);
    } catch (error) {
      if (!signal.aborted) {
        const message =
          error instanceof Error ? error.message : "Could not unlock this PDF.";
        if (unlocked) {
          setPdf(undefined);
          setResult({ state: "failed", message });
        } else setPasswordIssue(message);
      }
    } finally {
      if (!signal.aborted) setProcessing(false);
    }
  }
  async function start() {
    const error = specIssue(spec, data);
    if (error) {
      setIssue(error);
      return;
    }
    if (real && authenticated && !file) {
      setFileIssue("Choose a PDF, CSV, or XLSX statement first.");
      return;
    }
    extraction.current?.abort();
    const controller = new AbortController();
    extraction.current = controller;
    setIssue("");
    setResult(undefined);
    setProcessing(true);
    setStep(1);
    if (real && authenticated && file) {
      if (file.format === "pdf") {
        setPdf(undefined);
        try {
          await trackPdf(
            await uploadPdf(store, file.body, spec, controller.signal),
            controller.signal,
          );
        } catch (error) {
          if (!controller.signal.aborted)
            setResult({
              state: "failed",
              message:
                error instanceof Error
                  ? error.message
                  : "Could not extract this PDF.",
            });
        } finally {
          if (!controller.signal.aborted) setProcessing(false);
        }
        return;
      }
      const uploading = upload({ format: file.format, file: file.body, spec });
      const abort = () => uploading.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      try {
        const response = await uploading.unwrap();
        if (controller.signal.aborted) return;
        setUploaded(response);
        setMapping(response.sheets[0]?.mapping);
        setSelectedFile(undefined);
      } catch (error) {
        if (!controller.signal.aborted)
          setResult({ state: "failed", message: apiError(error).message });
      } finally {
        controller.signal.removeEventListener("abort", abort);
        if (!controller.signal.aborted) setProcessing(false);
      }
      return;
    }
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
  async function validateMapping() {
    if (!uploaded || !mapping || processing) return;
    const edits = new Map(
      context?.previewId ? rows.map((row) => [row.rowId, row]) : [],
    );
    setIssue("");
    setProcessing(true);
    setResult(undefined);
    setContext(undefined);
    setRows([]);
    setFileSummary(undefined);
    setAcknowledgeIssues(false);
    const controller = new AbortController();
    extraction.current = controller;
    const reviewing = reviewFile({ id: uploaded.uploadId, mapping });
    const abort = () => reviewing.abort();
    controller.signal.addEventListener("abort", abort, { once: true });
    try {
      const { data, revision } = await reviewing.unwrap();
      if (controller.signal.aborted) return;
      const latest =
        workspace && revision !== workspace.revision
          ? (
              await store
                .dispatch(
                  financeApi.endpoints.projection.initiate(workspace.ledger, {
                    subscribe: false,
                    forceRefetch: true,
                  }),
                )
                .unwrap()
            ).data.dataset
          : workspace?.dataset;
      if (controller.signal.aborted) return;
      setFileSummary(data.summary);
      if (data.state === "completed") {
        setResult({
          state: "completed",
          key: data.context.key,
          name: data.context.name,
          rows: data.rows,
        });
        setContext({ ...data.context, previewRevision: revision });
        setRows(
          data.rows.map((row) => {
            const previous = edits.get(row.rowId);
            if (!previous || previous.classStatus !== "Reviewed") return row;
            const candidate = { ...row, ...previous, duplicate: row.duplicate };
            return {
              ...candidate,
              selected:
                previous.selected &&
                row.duplicate.status !== "Confirmed" &&
                (row.duplicate.status !== "Possible" ||
                  candidate.keepSeparate) &&
                Boolean(latest && !rowIssue(candidate, latest)),
            };
          }),
        );
        setCommitId(nanoid());
      } else setResult(data);
    } catch (error) {
      if (!controller.signal.aborted) setIssue(apiError(error).message);
    } finally {
      controller.signal.removeEventListener("abort", abort);
      if (!controller.signal.aborted) setProcessing(false);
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
  const duplicates = context && duplicateChecker(context, data, rows);
  const skipped = duplicates
    ? rows.filter(
        (row) => !row.selected && duplicates.check(row).status !== "Unique",
      ).length
    : 0;
  async function confirm() {
    if (busy.current || !context || !commitId || previewStale) return;
    busy.current = true;
    const saving = commit(
      {
        context: { ...context, acknowledgeIssues },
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
    if (uploaded) {
      if (pdfId.current) void cancelPdf(store, pdfId.current);
      else void discardFile(uploaded.uploadId);
      pdfId.current = undefined;
      setPdf(undefined);
      setUploaded(undefined);
    }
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
        description={
          authenticated
            ? "Map and review statement movements before posting to your ledger."
            : "Review fictional statement movements before adding them to your ledger."
        }
      >
        <span className="finance-tag demo-mode">
          <ShieldCheck size={15} />{" "}
          {authenticated
            ? real
              ? "PDF / CSV / XLSX"
              : "Synthetic fixtures"
            : "Demo Mode"}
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
          {authenticated && (
            <div
              className="finance-actions"
              role="group"
              aria-label="Statement source"
            >
              <Button
                aria-pressed={real}
                onClick={() => {
                  reset();
                  setReal(true);
                }}
              >
                Upload PDF, CSV or XLSX
              </Button>
              <Button
                aria-pressed={!real}
                onClick={() => {
                  reset();
                  setReal(false);
                }}
              >
                Use a synthetic fixture
              </Button>
            </div>
          )}
          <div className="panel-header">
            <div>
              <h2>
                {real ? "Choose a statement file" : "Choose a demo statement"}
              </h2>
              <p>
                {real
                  ? "Upload an INR statement up to 4 MiB. PDFs can contain up to 20 pages. Review selected rows before posting."
                  : "Simulated extraction uses the selected fixture. PDF, CSV, and XLSX selection checks format and size only. Use fictional data."}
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
            {!real && (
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
            )}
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
            <strong>
              {real ? "Drop a statement file here" : "Drop a demo file here"}
            </strong>
            <small>
              {real
                ? "PDF, CSV or XLSX up to 4 MiB. Scanned PDFs use English OCR."
                : "PDF, CSV, or XLSX up to 10 MB. The file contents stay untouched."}
            </small>
            <input
              ref={filePicker}
              aria-label={real ? "Select statement file" : "Select demo file"}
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
                {metadata} · {real ? "ready to extract" : "metadata accepted"}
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
              {real ? "Extract statement" : "Use demo statement"}
            </Button>
            {!real && metadata && (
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
              <h2>
                {real
                  ? uploaded
                    ? "Map statement columns"
                    : "Extract statement"
                  : "Simulated extraction"}
              </h2>
              <p>
                {spec.institution} · {spec.period}
              </p>
            </div>
          </div>
          {processing ? (
            <>
              <progress
                aria-label="Statement extraction in progress"
                max={
                  pdf?.state === "extracting" && pdf.pages
                    ? pdf.pages
                    : undefined
                }
                value={
                  pdf?.state === "extracting" && pdf.pages
                    ? Math.max(0, pdf.page - 1)
                    : undefined
                }
              />
              <p role="status">
                {pdf?.state === "extracting" && pdf.pages
                  ? pdf.stage === "layout"
                    ? "Reconstructing the statement table…"
                    : (pdf.stage === "ocr"
                        ? "Running OCR on page "
                        : "Reading PDF page ") +
                      pdf.page +
                      " of " +
                      pdf.pages +
                      "."
                  : real
                    ? "Reading or validating statement rows…"
                    : "Generating fictional statement rows…"}
              </p>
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
          {pdf?.state === "password" && (
            <PdfPasswordDialog
              incorrect={pdf.incorrect}
              attemptsLeft={pdf.attemptsLeft}
              pending={processing}
              issue={passwordIssue}
              cancel={reset}
              unlock={(password) => void submitPdfPassword(password)}
            />
          )}
          {real && uploaded && mapping && (
            <MappingForm
              upload={uploaded}
              mapping={mapping}
              change={(next) => {
                setMapping(next);
                setResult(undefined);
                setContext(undefined);
                setFileSummary(undefined);
              }}
              submit={() => void validateMapping()}
              pending={processing}
            />
          )}
          {fileSummary && <ExtractionIssues summary={fileSummary} />}
          <div className="finance-actions">
            <Button
              onClick={() => {
                extraction.current?.abort();
                setProcessing(false);
                if (real) reset();
                else move(0);
              }}
            >
              {processing && file?.format === "pdf"
                ? "Cancel extraction"
                : "Back"}
            </Button>
            {result?.state === "completed" && !previewStale && (
              <Button variant="primary" onClick={() => move(2)}>
                Continue to classification
              </Button>
            )}
            {result?.state === "failed" && !uploaded && (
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
          {fileSummary && <ExtractionIssues summary={fileSummary} />}
          {fileSummary &&
            (fileSummary.rejected.length > 0 ||
              fileSummary.warnings.length > 0) && (
              <label className="finance-check">
                <input
                  type="checkbox"
                  checked={acknowledgeIssues}
                  onChange={(e) => setAcknowledgeIssues(e.target.checked)}
                />
                I reviewed the warnings and will post only the selected valid
                rows.
              </label>
            )}
          {previewStale && (
            <p className="warning" role="status">
              The workspace changed. Validate the mapping again to refresh this
              review.
            </p>
          )}
          <div className="finance-actions">
            <Button onClick={() => move(3)}>Back to review</Button>
            {context.previewId && (
              <Button onClick={() => move(1)}>Review statement again</Button>
            )}
            <Button
              variant="primary"
              onClick={confirm}
              disabled={
                processing ||
                previewStale ||
                Boolean(
                  fileSummary &&
                  (fileSummary.rejected.length ||
                    fileSummary.warnings.length) &&
                  !acknowledgeIssues,
                )
              }
            >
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
      {rules && <MerchantRules rows={rows} onClose={() => setRules(false)} />}
      {(discard || blocker.state === "blocked") && (
        <ConfirmAction
          title="Discard unfinished import?"
          description="Your current statement draft and review changes will be discarded."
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
