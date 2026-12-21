import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { FileUp, ShieldCheck } from "lucide-react";
import { Link, useBlocker, useBeforeUnload } from "react-router-dom";
import { useAppSelector, useAppStore } from "@/app/store";
import { financeApi, type ReviewResponse } from "@/app/finance-api";
import { apiError, type Receipt } from "@/app/api";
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
  summarizeAccount,
  summarizeLedger,
} from "@/features/financial/calculations";
import { dayLabel, inr } from "@/utils/format";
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
import {
  destinationMismatch,
  statementAccountLabel,
} from "./destination-account";
import { MerchantRules } from "./merchant-rules";
import { ReviewTable } from "./review-table";
import type { SavedPdfReview, SavedPdfSummary } from "./saved-pdf-contract";
import { savedEdits, restoreSavedEdits } from "./saved-pdf-progress";
import { useSavedPdf } from "./use-saved-pdf";
import { StatementSessionWarning } from "./statement-session-warning";
import { ExtractionIssues, MappingForm } from "./file-mapping";
import { ExtractionCorrection } from "./extraction-correction";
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

const draftMissing = (code?: string) =>
  code === "STATEMENT_DRAFT_UNAVAILABLE" || code === "STATEMENT_EXPIRED";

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
  commit: (
    request: ImportRequest,
    saved?: (id: string, receipt?: Receipt) => void,
    failed?: (code: string | undefined) => void,
  ) => SaveResult;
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
  const [resumeDraft] = financeApi.useResumePdfMutation();
  const [deleteDraft] = financeApi.useDeleteSavedPdfMutation();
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
  const savedIndex = financeApi.useSavedPdfQuery(undefined, {
    skip: !authenticated || step !== 0,
    refetchOnMountOrArgChange: true,
  });
  const [savedPdf, setSavedPdf] = useState<SavedPdfSummary>();
  const [resumeProgress, setResumeProgress] = useState<SavedPdfReview>();
  const [reviewedMapping, setReviewedMapping] = useState<StatementMapping>();
  const [discardSaved, setDiscardSaved] = useState<SavedPdfSummary>();
  const draftId = useRef<string | undefined>(undefined);
  const [sample, setSample] = useState(false);
  const real = authenticated && !sample;
  const [file, setSelectedFile] = useState<{
    body: File;
    format: StatementFormat;
  }>();
  const [uploaded, setUploaded] = useState<UploadPreview>();
  const [mapping, setMapping] = useState<StatementMapping>();
  const [fileSummary, setFileSummary] = useState<ExtractionSummary>();
  const [correction, setCorrection] =
    useState<ExtractionSummary["rejected"][number]>();
  const [acknowledgeIssues, setAcknowledgeIssues] = useState(false);
  const [acceptedDestination, setAcceptedDestination] = useState("");
  const destination = data.accounts.find(({ id }) => id === spec.accountId);
  const mismatch =
    uploaded?.pdf && destination
      ? destinationMismatch(uploaded.pdf, destination)
      : "";
  const destinationResolved = !mismatch || acceptedDestination === mismatch;
  const [metadata, setMetadata] = useState("");
  const [dragged, setDragged] = useState(false);
  const [fileIssue, setFileIssue] = useState("");
  const [issue, setIssue] = useState("");
  const [draftUnavailable, setDraftUnavailable] = useState(false);
  const [restoringReview, setRestoringReview] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState("");
  const [context, setContext] = useState<StatementContext>();
  const [result, setResult] = useState<Extraction>();
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [reviewBaseline, setReviewBaseline] = useState<ReviewRow[]>([]);
  const progress = useMemo(
    () =>
      savedPdf && reviewedMapping && context?.previewId && step < 5
        ? {
            accountId: context.accountId,
            mapping: reviewedMapping,
            reviewRevision: context.previewRevision,
            edits: savedEdits(rows, reviewBaseline),
          }
        : undefined,
    [savedPdf, reviewedMapping, context, reviewBaseline, rows, step],
  );
  const checkpoint = useSavedPdf(savedPdf, progress);
  const [rules, setRules] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [commitId, setCommitId] = useState<string>();
  const [receipt, setReceipt] = useState<Receipt>();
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
    if (draftActive && (!savedPdf || checkpoint.pending || checkpoint.saving)) {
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
    draftId.current =
      real && format === "pdf" ? crypto.randomUUID() : undefined;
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
        : (real ? file.name : format?.toUpperCase()) +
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
    checkpoint.clear();
    draftId.current = undefined;
    setSavedPdf(undefined);
    setResumeProgress(undefined);
    setReviewedMapping(undefined);
    setReviewBaseline([]);
    setDiscardSaved(undefined);
    setDraftUnavailable(false);
    setRestoringReview(false);
    setRestoreNotice("");
    setAcceptedDestination("");
    setReceipt(undefined);
    setCorrection(undefined);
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
  async function trackPdf(
    initial: PdfJobStatus,
    signal: AbortSignal,
    restoreMapping?: StatementMapping,
    reopened?: SavedPdfReview,
  ) {
    let status = initial;
    pdfId.current = initial.id;
    while (!signal.aborted) {
      setPdf(status);
      if (status.state === "ready") {
        if (restoreMapping) {
          await reviewUpload(
            status.preview,
            restoreMapping,
            signal,
            true,
            true,
          );
          if (!signal.aborted) setRestoringReview(false);
        } else {
          const savedMapping = reopened?.progress.mapping;
          setUploaded(status.preview);
          setMapping(savedMapping ?? status.preview.sheets[0]?.mapping);
          if (reopened && savedMapping && status.preview.pdf) {
            const destination = data.accounts.find(
              ({ id }) => id === reopened.progress.accountId,
            );
            const requested = {
              ...reopened.spec,
              accountId: reopened.progress.accountId,
            };
            if (
              destination &&
              accountCompatible(requested, data) &&
              !destinationMismatch(status.preview.pdf, destination)
            ) {
              await reviewUpload(
                status.preview,
                savedMapping,
                signal,
                true,
                false,
                reopened,
              );
            }
          }
        }
        return;
      }
      if (status.state === "failed") {
        if (restoreMapping) throw new Error(status.issue);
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
      await trackPdf(
        status,
        signal,
        restoringReview ? mapping : undefined,
        resumeProgress,
      );
    } catch (error) {
      if (!signal.aborted) {
        const message =
          error instanceof Error ? error.message : "Could not unlock this PDF.";
        if (unlocked) {
          setPdf(undefined);
          if (restoringReview) {
            setRestoringReview(false);
            reviewFailure(error);
          } else setResult({ state: "failed", message });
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
    if (real && !file) {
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
    if (real && file) {
      if (file.format === "pdf") {
        setPdf(undefined);
        try {
          const initial = await uploadPdf(
            store,
            file.body,
            spec,
            controller.signal,
            draftId.current,
          );
          if (controller.signal.aborted) return;
          setSavedPdf(initial.savedDraft);
          await trackPdf(initial, controller.signal);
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
  async function reviewUpload(
    source: UploadPreview,
    nextMapping: StatementMapping,
    signal: AbortSignal,
    openReview: boolean,
    restore = false,
    reopened = resumeProgress,
  ): Promise<boolean> {
    const reviewing = reviewFile({
      id: source.uploadId,
      mapping: nextMapping,
      ...(source.pdf
        ? {
            destinationAccountId:
              reopened?.progress.accountId ?? spec.accountId,
            acknowledgeAccountMismatch: Boolean(
              mismatch && destinationResolved,
            ),
          }
        : {}),
    });
    const abort = () => reviewing.abort();
    signal.addEventListener("abort", abort, { once: true });
    try {
      const { data: reviewed, revision } = await reviewing.unwrap();
      if (signal.aborted) return false;
      if (reviewed.state !== "completed") {
        if (restore) throw new Error(reviewed.message);
        setMapping(nextMapping);
        setFileSummary(reviewed.summary);
        setResult(reviewed);
        setContext(undefined);
        setRows([]);
        return true;
      }
      const sameSource =
        context?.previewId &&
        context.key === reviewed.context.key &&
        context.accountId === reviewed.context.accountId;
      if (restore && context?.previewId && !sameSource)
        throw new Error(
          "The statement source or destination changed. Your previous review is still in this tab.",
        );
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
      if (signal.aborted) return false;

      const edits = new Map(
        sameSource ? rows.map((row) => [row.rowId, row]) : [],
      );
      const savedProgress = reopened?.progress;
      const useSaved = Boolean(
        savedProgress?.mapping &&
        savedProgress.accountId === reviewed.context.accountId,
      );
      const merged =
        useSaved && savedProgress
          ? restoreSavedEdits(reviewed.rows, savedProgress, revision)
          : reviewed.rows.map((row): ReviewRow => {
              const previous = edits.get(row.rowId);
              if (
                !previous ||
                previous.date !== row.date ||
                previous.amount !== row.amount ||
                previous.direction !== row.direction ||
                previous.reference !== row.reference ||
                previous.description !== row.description
              )
                return restore && sameSource
                  ? { ...row, selected: false }
                  : row;
              const keepSeparate =
                previous.keepSeparate && context?.previewRevision === revision;
              return previous.classStatus === "Reviewed"
                ? {
                    ...row,
                    excluded: previous.excluded,
                    type: previous.type,
                    classStatus: previous.classStatus,
                    merchant: previous.merchant,
                    categoryId: previous.categoryId,
                    subcategoryId: previous.subcategoryId,
                    eventId: previous.eventId,
                    counterpartId: previous.counterpartId,
                    originalId: previous.originalId,
                    rememberMerchant: previous.rememberMerchant,
                    suggestion: previous.suggestion,
                    keepSeparate,
                    selected: previous.selected,
                  }
                : {
                    ...row,
                    excluded: previous.excluded,
                    eventId: previous.eventId,
                    keepSeparate,
                    selected: previous.selected,
                  };
            });
      const dataset = latest ?? data;
      const { check } = duplicateChecker(reviewed.context, dataset, merged);
      const safeRows = merged.map((row) => {
        if (!row.selected) return row;
        const status = check(row).status;
        return {
          ...row,
          selected:
            !row.excluded &&
            (status === "Unique" ||
              (status === "Possible" && row.keepSeparate)) &&
            !rowIssue(row, dataset),
        };
      });
      setUploaded(source);
      setMapping(nextMapping);
      setReviewedMapping(nextMapping);
      setReviewBaseline(reviewed.rows);
      setResumeProgress(undefined);
      setFileSummary(reviewed.summary);
      setResult({
        state: "completed",
        key: reviewed.context.key,
        name: reviewed.context.name,
        rows: reviewed.rows,
      });
      setContext({ ...reviewed.context, previewRevision: revision });
      setRows(safeRows);
      setCommitId(nanoid());
      setDraftUnavailable(false);
      if (restore || useSaved) {
        const selected = safeRows.filter((row) => row.selected).length;
        const previouslySelected = (
          useSaved && savedProgress ? savedProgress.edits : rows
        ).filter((row) => row.selected).length;
        const deselected = Math.max(0, previouslySelected - selected);
        setRestoreNotice(
          "Statement review restored. " +
            (sameSource || useSaved
              ? selected + " previously selected rows are still selected. "
              : "") +
            (deselected
              ? deselected + " previously selected rows need another look. "
              : "") +
            "Check the review before you confirm the import.",
        );
      }
      if (openReview) setStep(3);
      return true;
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }

  function reviewFailure(error: unknown) {
    const failure = apiError(error);
    if (draftMissing(failure.code)) setDraftUnavailable(true);
    else setIssue(error instanceof Error ? error.message : failure.message);
  }

  async function validateMapping(nextMapping = mapping, openReview = false) {
    if (
      !uploaded ||
      !nextMapping ||
      processing ||
      draftUnavailable ||
      !destinationResolved
    )
      return false;
    setIssue("");
    setProcessing(true);
    setAcknowledgeIssues(false);
    const controller = new AbortController();
    extraction.current = controller;
    try {
      return await reviewUpload(
        uploaded,
        nextMapping,
        controller.signal,
        openReview,
      );
    } catch (error) {
      if (!controller.signal.aborted) reviewFailure(error);
      return false;
    } finally {
      if (!controller.signal.aborted) setProcessing(false);
    }
  }

  async function restoreReview() {
    if (
      (!file && !savedPdf) ||
      !mapping ||
      !draftUnavailable ||
      busy.current ||
      processing ||
      restoringReview
    )
      return;
    extraction.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    extraction.current = controller;
    setStep(1);
    setIssue("");
    setAcknowledgeIssues(false);
    setProcessing(true);
    setRestoringReview(true);
    setPdf(undefined);
    setPasswordIssue("");
    try {
      if (uploaded) {
        try {
          await reviewUpload(uploaded, mapping, signal, true, true);
          if (!signal.aborted) setRestoringReview(false);
          return;
        } catch (error) {
          if (signal.aborted) return;
          if (!draftMissing(apiError(error).code)) throw error;
        }
      }
      if (savedPdf) {
        const pending = resumeDraft(savedPdf.id);
        const abort = () => pending.abort();
        signal.addEventListener("abort", abort, { once: true });
        try {
          const { job } = await pending.unwrap();
          if (!signal.aborted) await trackPdf(job, signal, mapping);
        } finally {
          signal.removeEventListener("abort", abort);
        }
      } else if (file?.format === "pdf") {
        const next = await uploadPdf(store, file.body, spec, signal);
        if (!signal.aborted) await trackPdf(next, signal, mapping);
      } else if (file) {
        const pending = upload({ format: file.format, file: file.body, spec });
        const abort = () => pending.abort();
        signal.addEventListener("abort", abort, { once: true });
        try {
          const preview = await pending.unwrap();
          if (!signal.aborted)
            await reviewUpload(preview, mapping, signal, true, true);
          if (!signal.aborted) setRestoringReview(false);
        } finally {
          signal.removeEventListener("abort", abort);
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        setRestoringReview(false);
        reviewFailure(error);
      }
    } finally {
      if (!signal.aborted) setProcessing(false);
    }
  }
  async function openSavedReview(index: SavedPdfSummary) {
    if (processing || busy.current) return;
    const controller = new AbortController();
    extraction.current?.abort();
    extraction.current = controller;
    const { signal } = controller;
    setIssue("");
    setPasswordIssue("");
    setProcessing(true);
    const pending = resumeDraft(index.id);
    const abort = () => pending.abort();
    signal.addEventListener("abort", abort, { once: true });
    try {
      const { review, job } = await pending.unwrap();
      if (signal.aborted) return;
      setSavedPdf(review.summary);
      setResumeProgress(review);
      setSpec({ ...review.spec, accountId: review.progress.accountId });
      setAcceptedDestination("");
      setStep(1);
      await trackPdf(job, signal, undefined, review);
    } catch (error) {
      if (!signal.aborted) reviewFailure(error);
    } finally {
      signal.removeEventListener("abort", abort);
      if (!signal.aborted) setProcessing(false);
    }
  }

  async function saveAndExit() {
    if (busy.current || processing) return;
    busy.current = true;
    setProcessing(true);
    try {
      if (await checkpoint.flush()) reset();
    } finally {
      setProcessing(false);
      busy.current = false;
    }
  }

  async function removeSavedReview(target: SavedPdfSummary) {
    try {
      await deleteDraft({ id: target.id, version: target.version }).unwrap();
      reset();
      if (step === 0) void savedIndex.refetch();
    } catch (error) {
      setDiscardSaved(undefined);
      setDiscard(false);
      setIssue(apiError(error).message);
      if (step === 0) void savedIndex.refetch();
    }
  }

  function cancelRestoration() {
    extraction.current?.abort();
    if (pdfId.current) void cancelPdf(store, pdfId.current);
    pdfId.current = undefined;
    setPdf(undefined);
    setIssue("");
    setRestoringReview(false);
    setProcessing(false);
  }

  const pdfFile =
    file?.format === "pdf"
      ? file.body
      : savedPdf
        ? "/api/v1/imports/saved-pdf/" +
          encodeURIComponent(savedPdf.id) +
          "/source"
        : undefined;
  const pdfFlow = Boolean(
    pdfFile || uploaded?.pdf || context?.key.startsWith("pdf:"),
  );
  const visibleSteps = steps
    .map((label, index) => ({ label, index }))
    .filter(({ index }) => !pdfFlow || index !== 2);
  const extractionIssues = fileSummary && (
    <ExtractionIssues
      summary={fileSummary}
      pdf={uploaded?.pdf}
      file={pdfFile}
      correct={
        step < 4
          ? (candidate) => {
              setIssue("");
              setCorrection(candidate);
            }
          : undefined
      }
    />
  );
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
  const account =
    context && data.accounts.find(({ id }) => id === context.accountId);
  const impact = account && summarizeAccount(account, selectedTransactions);
  const duplicates = context && duplicateChecker(context, data, rows);
  const unreviewed = rows.filter(
    (row) =>
      !row.excluded &&
      !row.selected &&
      duplicates?.check(row).status !== "Confirmed" &&
      (Boolean(rowIssue(row, data)) ||
        duplicates?.check(row).status === "Possible"),
  ).length;
  const needsPostingAcknowledgement = Boolean(
    fileSummary &&
    (fileSummary.rejected.length || fileSummary.warnings.length || unreviewed),
  );
  const skipped = duplicates
    ? rows.filter(
        (row) => !row.selected && duplicates.check(row).status !== "Unique",
      ).length
    : 0;
  async function confirm() {
    if (
      busy.current ||
      !context ||
      !commitId ||
      previewStale ||
      draftUnavailable ||
      (needsPostingAcknowledgement && !acknowledgeIssues)
    )
      return;
    busy.current = true;
    let savedPdfVersion: number | undefined;
    if (savedPdf) {
      setProcessing(true);
      const latest = await checkpoint.flush();
      if (!latest) {
        setProcessing(false);
        busy.current = false;
        return;
      }
      savedPdfVersion = latest.version;
    }
    let missing = false;
    const saving = commit(
      {
        context: { ...context, acknowledgeIssues, savedPdfVersion },
        rows,
        batchId: commitId,
        importedAt: new Date().toISOString(),
      },
      (id, saved) => {
        setCommitId(id);
        setReceipt(saved);
      },
      (code) => {
        missing = draftMissing(code);
      },
    );
    if (saving instanceof Promise) setProcessing(true);
    const error = saving instanceof Promise ? await saving : saving;
    setProcessing(false);
    if (error) {
      if (missing) {
        setDraftUnavailable(true);
        setIssue("");
      } else setIssue(error);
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
      setSelectedFile(undefined);
      setMetadata("");
    }
    checkpoint.clear();
    setSavedPdf(undefined);
    setResumeProgress(undefined);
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
            ? real
              ? "Map and review statement movements before posting to your ledger."
              : "This workflow uses built-in sample transactions."
            : "Review fictional statement movements before adding them to your ledger."
        }
      >
        <span className="finance-tag demo-mode">
          <ShieldCheck size={15} />{" "}
          {authenticated ? (real ? "File upload" : "Sample data") : "Demo Mode"}
        </span>
        <Button onClick={() => setRules(true)}>Manage rules</Button>
      </PageHeader>
      {real && (file || savedPdf) && step > 0 && (
        <p className="empty-text phase3-break">
          Source file {file?.body.name ?? savedPdf?.fileName}
        </p>
      )}
      <ol className="import-steps" aria-label="Import progress">
        {visibleSteps.map(({ label, index: i }, position) => (
          <li
            key={label}
            ref={step === i ? currentStep : undefined}
            tabIndex={-1}
            aria-current={step === i ? "step" : undefined}
            data-complete={i < step}
          >
            <span>{position + 1}</span>
            {pdfFlow && i === 1 ? "Check PDF" : label}
          </li>
        ))}
      </ol>
      {real && context?.previewId && draftActive && <StatementSessionWarning />}
      {savedPdf && draftActive && (
        <section
          className="panel event-section"
          aria-label="Saved PDF progress"
        >
          <div className="finance-actions">
            <p role="status">
              {checkpoint.issue
                ? "Review changes are waiting to be saved."
                : checkpoint.saving
                  ? "Saving review changes\u2026"
                  : checkpoint.pending
                    ? "Unsaved review changes"
                    : "Draft saved at " +
                      new Date(
                        (checkpoint.summary ?? savedPdf).savedAt,
                      ).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
            </p>
            {checkpoint.issue && (
              <Button
                disabled={processing || checkpoint.saving}
                onClick={() => void checkpoint.flush()}
              >
                Retry save
              </Button>
            )}
            <Button
              disabled={processing || restoringReview}
              onClick={() => void saveAndExit()}
            >
              Save and exit
            </Button>
          </div>
          {checkpoint.issue && (
            <p className="negative" role="alert">
              {checkpoint.issue}
            </p>
          )}
        </section>
      )}
      {step === 0 && real && savedIndex.currentData && (
        <section className="panel event-section">
          <div className="panel-header">
            <h2>Saved statement draft</h2>
          </div>
          <p className="phase3-break">{savedIndex.currentData.fileName}</p>
          {savedIndex.currentData.unreadable && (
            <p role="alert">
              The saved file could not be opened. Restore the server's draft key
              or start a new import.
            </p>
          )}
          <p>
            {data.accounts.find(
              ({ id }) => id === savedIndex.currentData?.accountId,
            )?.name ?? "Choose a destination account"}
            {" \u00b7 "}
            {savedIndex.currentData.selectedCount} selected
          </p>
          <p>
            Saved {new Date(savedIndex.currentData.savedAt).toLocaleString()}
            {" \u00b7 "}Expires{" "}
            {new Date(savedIndex.currentData.expiresAt).toLocaleString()}
          </p>
          <div className="finance-actions">
            <Button
              variant="primary"
              disabled={processing || savedIndex.currentData.unreadable}
              onClick={() =>
                savedIndex.currentData &&
                void openSavedReview(savedIndex.currentData)
              }
            >
              Resume draft
            </Button>
            <Button
              disabled={processing}
              onClick={() =>
                setDiscardSaved(savedIndex.currentData ?? undefined)
              }
            >
              Start new
            </Button>
          </div>
        </section>
      )}
      {step === 0 && !(real && savedIndex.currentData) && (
        <section className="panel event-section">
          {real && file?.format === "pdf" && (
            <p className="empty-text">
              The PDF and review choices are saved privately for seven days
              after the last save.
            </p>
          )}
          {authenticated && (
            <div
              className="finance-actions"
              role="group"
              aria-label="Statement source"
            >
              <Button
                variant={real ? "primary" : "outline"}
                aria-pressed={real}
                onClick={() => {
                  if (real) return;
                  reset();
                  setSample(false);
                }}
              >
                Upload PDF, CSV or XLSX
              </Button>
              <Button
                variant={sample ? "primary" : "outline"}
                aria-pressed={!real}
                onClick={() => {
                  if (sample) return;
                  reset();
                  setSample(true);
                }}
              >
                Use a synthetic fixture
              </Button>
            </div>
          )}
          <div className="panel-header">
            <div>
              <h2>
                {real ? "Choose a statement file" : "Choose a sample statement"}
              </h2>
              <p>
                {real
                  ? "Upload an INR statement up to 4 MiB. PDFs can contain up to 20 pages. Review selected rows before posting."
                  : authenticated
                    ? "Run a built-in sample to try the review workflow. Choose file upload to extract a statement."
                    : "Demo mode uses fictional transactions. Sign in to extract rows from a statement."}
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
          {(real || !authenticated) && (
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
                {real
                  ? "Drop a statement file here"
                  : "Drop a sample file to check its format"}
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
                <p className="positive phase3-break" role="status">
                  {metadata} · {real ? "ready to extract" : "metadata accepted"}
                </p>
              )}
            </div>
          )}
          {fileIssue && (
            <p className="negative" role="alert">
              {fileIssue}
            </p>
          )}
          <div className="finance-actions">
            <Button
              variant="primary"
              disabled={Boolean(context) || (real && !file)}
              onClick={() => {
                setFileIssue("");
                void start();
              }}
            >
              {real
                ? "Extract statement"
                : authenticated
                  ? "Run sample import"
                  : "Use demo statement"}
            </Button>
            {!authenticated && (
              <Button asChild>
                <Link to="/login">Sign in to extract a statement</Link>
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
                    ? uploaded.pdf
                      ? "Check your statement"
                      : "Map statement columns"
                    : "Extract statement"
                  : "Sample statement"}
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
              cancel={restoringReview ? cancelRestoration : reset}
              unlock={(password) => void submitPdfPassword(password)}
            />
          )}
          {resumeProgress?.progress.mapping && uploaded && (
            <p role="status">
              Open Review transactions to restore the saved row choices.
            </p>
          )}
          {real && uploaded && mapping && !draftUnavailable && (
            <MappingForm
              upload={uploaded}
              mapping={mapping}
              change={(next) => {
                setMapping({ ...next, corrections: undefined });
                setResult(undefined);
                setFileSummary(undefined);
                setIssue(
                  mapping.corrections?.length
                    ? "Review the changed mapping and check your prior corrections again."
                    : "",
                );
              }}
              submit={() =>
                void validateMapping(mapping, Boolean(uploaded.pdf))
              }
              pending={processing}
              destination={
                uploaded.pdf && (
                  <div className="statement-destination">
                    <label>
                      Destination account
                      <select
                        value={
                          availableAccounts.some(
                            ({ id }) => id === spec.accountId,
                          )
                            ? spec.accountId
                            : ""
                        }
                        disabled={processing}
                        required
                        aria-describedby={
                          [
                            context?.previewId &&
                              "statement-destination-change",
                            mismatch && "statement-account-warning",
                          ]
                            .filter(Boolean)
                            .join(" ") || undefined
                        }
                        onChange={(event) => {
                          const next = availableAccounts.find(
                            ({ id }) => id === event.target.value,
                          );
                          if (!next) return;
                          update({
                            ...spec,
                            accountId: next.id,
                            institution: next.institution || next.name,
                          });
                          setAcceptedDestination("");
                          setContext(undefined);
                          setResumeProgress(undefined);
                          setReviewedMapping(undefined);
                          setRows([]);
                          setResult(undefined);
                          setFileSummary(undefined);
                          setCommitId(undefined);
                        }}
                      >
                        <option value="" disabled>
                          Choose an active account
                        </option>
                        {availableAccounts.map((account) => (
                          <option key={account.id} value={account.id}>
                            {statementAccountLabel(account)} {"\u00b7"} Opening
                            balance date {dayLabel(account.openingDate)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {(context?.previewId ||
                      resumeProgress?.progress.mapping) && (
                      <small id="statement-destination-change">
                        Selecting a different account clears row edits and
                        selections.
                      </small>
                    )}
                    {mismatch && (
                      <div className="statement-account-warning">
                        <p role="alert" id="statement-account-warning">
                          <strong>Possible account mismatch.</strong> {mismatch}{" "}
                          Choose the correct account or confirm this
                          destination.
                        </p>
                        <label className="phase3-check">
                          <input
                            type="checkbox"
                            disabled={processing}
                            checked={destinationResolved}
                            onChange={(event) =>
                              setAcceptedDestination(
                                event.target.checked ? mismatch : "",
                              )
                            }
                          />
                          Use {destination?.name} for this statement anyway
                        </label>
                      </div>
                    )}
                  </div>
                )
              }
              blocked={
                Boolean(uploaded.pdf) &&
                (!destinationResolved ||
                  !availableAccounts.some(({ id }) => id === spec.accountId))
              }
            />
          )}
          {extractionIssues}
          <div className="finance-actions">
            {draftUnavailable ? (
              restoringReview ? (
                <Button onClick={cancelRestoration}>Cancel restore</Button>
              ) : context ? (
                <Button onClick={() => move(3)}>Back to review</Button>
              ) : null
            ) : (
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
            )}
            {!pdfFlow &&
              result?.state === "completed" &&
              !previewStale &&
              !draftUnavailable && (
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
          {restoreNotice && (
            <p className="panel" role="status">
              {restoreNotice}
            </p>
          )}
          {extractionIssues}
          <div inert={processing}>
            <ReviewTable
              rows={rows}
              context={context}
              onChange={setRows}
              onChangeDestination={uploaded?.pdf ? () => move(1) : undefined}
              pdfFile={pdfFile}
              summary={fileSummary}
            />
          </div>
          <div className="finance-actions">
            <Button disabled={processing} onClick={() => move(pdfFlow ? 1 : 2)}>
              Back
            </Button>
            <Button
              variant="primary"
              disabled={!selected.length || processing}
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
                {context.name}
                {account ? " \u00b7 " + account.name : ""}
                {fileSummary?.dateRange
                  ? " \u00b7 " +
                    dayLabel(fileSummary.dateRange.from) +
                    " to " +
                    dayLabel(fileSummary.dateRange.through)
                  : " \u00b7 " + context.period}
                . The selected rows will be validated again before saving.
              </p>
            </div>
          </div>
          <SummaryCards
            items={[
              { label: "Selected rows", value: selected.length },
              {
                label: "Unresolved candidates",
                value: fileSummary?.rejected.length ?? 0,
              },
              {
                label: "Unselected normalized rows",
                value: rows.length - selected.length,
              },
              ...(fileSummary?.completeness
                ? [
                    {
                      label: "Extracted statement debits",
                      value: inr(fileSummary.completeness.debit),
                    },
                    {
                      label: "Extracted statement credits",
                      value: inr(fileSummary.completeness.credit),
                    },
                  ]
                : []),
              ...(impact
                ? [
                    {
                      label: "Selected account balance change",
                      value: inr(impact.inflows - impact.outflows),
                    },
                  ]
                : []),
              { label: "Income", value: inr(summary.income) },
              {
                label: "Expenses before refunds",
                value: inr(
                  selectedTransactions.reduce(
                    (sum, row) =>
                      sum + (row.type === "expense" ? row.amountInPaise : 0),
                    0,
                  ),
                ),
              },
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
          {extractionIssues}
          {needsPostingAcknowledgement && (
            <label className="finance-check">
              <input
                type="checkbox"
                checked={acknowledgeIssues}
                onChange={(e) => setAcknowledgeIssues(e.target.checked)}
              />
              I reviewed the warnings and will post only the selected valid
              rows.
              {unreviewed > 0 &&
                " This leaves " +
                  unreviewed +
                  " unreviewed rows out of the import."}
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
            {context.previewId && !draftUnavailable && (
              <Button onClick={() => move(1)}>Review statement again</Button>
            )}
            <Button
              variant="primary"
              onClick={confirm}
              disabled={
                processing ||
                previewStale ||
                draftUnavailable ||
                (needsPostingAcknowledgement && !acknowledgeIssues)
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
                {receipt?.posted ?? selected.length} transactions saved · Batch{" "}
                {commitId}
              </p>
              {receipt?.posted !== undefined && (
                <p>
                  {receipt.duplicates ?? 0} duplicates skipped ·{" "}
                  {receipt.excluded ?? 0} other candidates excluded
                </p>
              )}
            </div>
          </div>
          <div className="finance-actions">
            <Button asChild variant="primary">
              <Link to={"/transactions?batch=" + commitId}>
                View imported transactions
              </Link>
            </Button>
            <Button
              onClick={() => {
                reset();
                setSample(false);
              }}
            >
              Start another import
            </Button>
          </div>
        </section>
      )}
      {draftUnavailable &&
        !restoringReview &&
        (file || savedPdf) &&
        mapping && (
          <section className="panel event-section">
            <div role="alert">
              <h2>Restore statement review</h2>
              <p>
                The server preview is unavailable. Restore the draft to check
                the matching rows again.
              </p>
            </div>
            <div className="finance-actions">
              <Button
                variant="primary"
                disabled={processing}
                onClick={() => void restoreReview()}
              >
                Restore statement review
              </Button>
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
          <Button
            variant="ghost"
            disabled={checkpoint.saving || processing}
            onClick={() => setDiscard(true)}
          >
            Discard draft
          </Button>
        </div>
      )}
      {history}
      {correction && mapping && (
        <ExtractionCorrection
          key={correction.row}
          candidate={correction}
          file={pdfFile}
          pending={processing}
          issue={issue}
          cancel={() => {
            setCorrection(undefined);
            setIssue("");
          }}
          save={(entry) =>
            validateMapping({
              ...mapping,
              corrections: [...(mapping.corrections ?? []), entry],
            })
          }
        />
      )}
      {rules && <MerchantRules rows={rows} onClose={() => setRules(false)} />}
      {(discardSaved || discard || blocker.state === "blocked") && (
        <ConfirmAction
          title={
            blocker.state === "blocked" && savedPdf
              ? "Save and leave this review?"
              : "Discard unfinished import?"
          }
          description={
            blocker.state === "blocked" && savedPdf
              ? "Resume the draft from Statement Import when you return."
              : "Your current statement draft and review changes will be discarded."
          }
          label={
            blocker.state === "blocked" && savedPdf
              ? "Save and leave"
              : "Discard import"
          }
          onClose={() => {
            setDiscard(false);
            setDiscardSaved(undefined);
            blocker.reset?.();
          }}
          onConfirm={async () => {
            if (blocker.state === "blocked" && savedPdf) {
              if (!(await checkpoint.flush())) {
                blocker.reset?.();
                return;
              }
              reset();
              blocker.proceed?.();
              return;
            }
            const target =
              discardSaved ??
              (discard && savedPdf
                ? ((await checkpoint.flush()) ?? checkpoint.summary)
                : undefined);
            if (target) {
              await removeSavedReview(target);
              return;
            }
            reset();
            blocker.proceed?.();
          }}
        />
      )}
    </div>
  );
}
