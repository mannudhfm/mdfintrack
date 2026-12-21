import { createHash, randomUUID } from "node:crypto";
import type { Logger } from "pino";
import type { StatementSpec } from "../../../frontend/src/features/statement-import/statement-fixtures.js";
import type { PdfJobStatus } from "../../../frontend/src/features/statement-import/upload-contract.js";
import { ApiError, invalid } from "../http/errors.js";
import { STATEMENT_DRAFT_TTL_MS, type statementDrafts } from "./drafts.js";
import { normalizeTable, previewTables } from "./normalize.js";
import { extractPdf } from "./pdf-extract.js";
import { StatementError } from "./table.js";
import type { PdfLimits } from "./pdf-limits.js";

type Owner = { workspaceId: string; sessionId: string };
type Job = Owner & {
  id: string;
  spec: StatementSpec;
  digest: string;
  savedPdfId?: string;
  raw?: Buffer;
  timer: NodeJS.Timeout;
  controller: AbortController;
  attempts: number;
  status:
    | Exclude<PdfJobStatus, { state: "ready" }>
    | { id: string; state: "ready"; uploadId: string };
};
const busy = () =>
  new ApiError(
    429,
    "STATEMENT_BUSY",
    "PDF extraction is busy. Try again shortly.",
  );
const unavailable = () =>
  new ApiError(
    404,
    "PDF_JOB_UNAVAILABLE",
    "This PDF job is unavailable. Upload the file again.",
  );
const matches = (job: Job, owner: Owner) =>
  job.sessionId === owner.sessionId && job.workspaceId === owner.workspaceId;

export function assertPdf(raw: Buffer) {
  if (!/^%PDF-\d\.\d(?:\r|\n)/u.test(raw.subarray(0, 12).toString("ascii")))
    throw invalid("Choose a valid PDF statement.");
}

export function pdfJobs(
  drafts: ReturnType<typeof statementDrafts>,
  limits: PdfLimits,
  logger: Logger,
  development: boolean,
) {
  const jobs = new Map<string, Job>();
  const recent = new Map<string, { expires: number; count: number }>();
  let active = 0;
  function get(id: string, owner: Owner) {
    const job = jobs.get(id);
    if (!job || !matches(job, owner)) throw unavailable();
    return job;
  }
  function clearRaw(job: Job) {
    job.raw?.fill(0);
    job.raw = undefined;
  }
  function discard(job: Job) {
    jobs.delete(job.id);
    clearTimeout(job.timer);
    job.controller.abort();
    clearRaw(job);
    if (job.status.state === "ready") {
      try {
        drafts.discard(job.status.uploadId, job);
      } catch {
        /* The draft expired or was consumed. */
      }
    }
  }
  function changeTimer(job: Job, ttl: number) {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => discard(job), ttl).unref();
  }
  function fail(job: Job, issue: string) {
    clearRaw(job);
    job.status = { id: job.id, state: "failed", issue };
    changeTimer(job, 120_000);
  }
  function run(job: Job, password?: string) {
    if (active >= limits.concurrentJobs) throw busy();
    active++;
    const started = performance.now();
    job.status = {
      id: job.id,
      state: "extracting",
      page: 0,
      pages: 0,
      stage: "opening",
    };
    changeTimer(job, 120_000);
    void extractPdf(
      job.raw!,
      password,
      job.controller.signal,
      (page, pages, stage) => {
        job.status = { id: job.id, state: "extracting", page, pages, stage };
      },
      limits,
    )
      .then((result) => {
        if (result.kind === "failed")
          logger.info(
            {
              code: result.code,
              elapsedMs: Math.round(performance.now() - started),
            },
            "PDF extraction did not finish",
          );
        if (job.controller.signal.aborted) return;
        if (result.kind === "password") {
          if (job.attempts >= 3)
            return fail(
              job,
              "Password attempts exhausted. Upload the PDF again to retry.",
            );
          job.status = {
            id: job.id,
            state: "password",
            incorrect: result.incorrect,
            attemptsLeft: 3 - job.attempts,
          };
          changeTimer(job, 120_000);
          return;
        }
        if (result.kind === "failed") return fail(job, result.issue);
        const diagnostic = result.layout.diagnostics;
        if (diagnostic) {
          logger.info(
            {
              parser: result.layout.parser,
              pages: result.layout.pages,
              processed: diagnostic.pages.length,
              usableTextPages: diagnostic.pages.filter(
                (page) => page.method === "text" && page.candidates > 0,
              ).length,
              ocrAttempted: diagnostic.pages.filter((page) => page.ocrAttempted)
                .length,
              candidates: diagnostic.pages.reduce(
                (total, page) => total + page.candidates,
                0,
              ),
              omittedPages: result.layout.omittedPages.length,
              unparsedRegions: diagnostic.unparsed.length,
              elapsedMs: Math.round(performance.now() - started),
              peakRssKiB: result.peakRssKiB,
            },
            "PDF extraction completed",
          );
          if (development)
            logger.debug(
              { pages: diagnostic.pages },
              "PDF page extraction counts",
            );
        }
        clearRaw(job);
        const uploadId = drafts.add({
          workspaceId: job.workspaceId,
          sessionId: job.sessionId,
          spec: job.spec,
          digest: job.digest,
          format: "pdf",
          savedPdfId: job.savedPdfId,
          tables: result.tables,
          pdf: result.layout,
        });
        job.status = { id: job.id, state: "ready", uploadId };
        changeTimer(job, STATEMENT_DRAFT_TTL_MS);
      })
      .catch(() => {
        if (!job.controller.signal.aborted)
          fail(job, "The PDF draft could not be created. Try again shortly.");
      })
      .finally(() => {
        active--;
      });
  }
  return {
    start(owner: Owner, spec: StatementSpec, raw: Buffer, savedPdfId?: string) {
      assertPdf(raw);
      if (active >= limits.concurrentJobs) throw busy();
      const now = Date.now();
      for (const [id, entry] of recent)
        if (entry.expires <= now) recent.delete(id);
      const entry = recent.get(owner.workspaceId) ?? {
        expires: now + 60_000,
        count: 0,
      };
      if (
        entry.count >= limits.startsPerMinute ||
        (!recent.has(owner.workspaceId) && recent.size >= 128)
      )
        throw busy();
      for (const job of jobs.values()) if (matches(job, owner)) discard(job);
      if (
        jobs.size >= 8 ||
        [...jobs.values()].filter((job) => job.raw).length >= 2
      )
        throw busy();
      entry.count++;
      recent.set(owner.workspaceId, entry);
      const id = randomUUID();
      const job: Job = {
        ...owner,
        id,
        spec,
        savedPdfId,
        raw,
        digest: createHash("sha256").update(raw).digest("hex"),
        controller: new AbortController(),
        attempts: 0,
        status: {
          id,
          state: "extracting",
          page: 0,
          pages: 0,
          stage: "opening",
        },
        timer: setTimeout(() => discard(job), 120_000).unref(),
      };
      jobs.set(id, job);
      run(job);
      return job.status;
    },
    status(id: string, owner: Owner): PdfJobStatus {
      const { status } = get(id, owner);
      if (status.state !== "ready") return status;
      const draft = drafts.get(status.uploadId, owner);
      const sheets = previewTables(draft.tables);
      let analysis;
      try {
        const { summary } = normalizeTable(
          draft.tables,
          sheets[0]!.mapping,
          draft.spec.type === "credit",
          { period: draft.spec.period, pdf: draft.pdf },
        );
        analysis = {
          dateRange: summary.dateRange,
          statementPeriod: summary.statementPeriod,
          reconciliation: summary.completeness?.status,
        };
      } catch (error) {
        if (!(error instanceof StatementError)) throw error;
      }
      return {
        id,
        state: "ready",
        preview: { uploadId: draft.id, sheets, pdf: draft.pdf, analysis },
      };
    },
    password(id: string, owner: Owner, password: string) {
      const job = get(id, owner);
      if (job.status.state !== "password")
        throw new ApiError(
          409,
          "PDF_PASSWORD_STATE",
          "This PDF job is not waiting for a password.",
        );
      if (active >= limits.concurrentJobs) throw busy();
      job.attempts++;
      run(job, password);
      return job.status;
    },
    discard(id: string, owner: Owner) {
      discard(get(id, owner));
    },
  };
}
