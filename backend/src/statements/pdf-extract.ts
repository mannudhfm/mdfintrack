import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import type {
  PdfLayout,
  PdfProgressStage,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import type { Table } from "./table.js";
import { readPdfLimits, type PdfLimits } from "./pdf-limits.js";

export type PdfFailureCode =
  | "CANCELED"
  | "EXTRACTION_TIMEOUT"
  | "OCR_TIMEOUT"
  | "WORKER_UNAVAILABLE"
  | "WORKER_EXITED"
  | "WORKER_HANDOFF_FAILED"
  | "UNREADABLE_DOCUMENT"
  | "EXTRACTION_FAILED";

type Outcome =
  | {
      kind: "ready";
      layout: PdfLayout;
      tables: Table[];
      peakRssKiB: number;
      cpuMs: number;
    }
  | { kind: "password"; incorrect: boolean }
  | { kind: "failed"; issue: string; code: PdfFailureCode };

export function extractPdf(
  raw: Buffer,
  password: string | undefined,
  signal: AbortSignal,
  progress: (page: number, pages: number, stage: PdfProgressStage) => void,
  limits: PdfLimits = readPdfLimits(),
) {
  return new Promise<Outcome>((resolve) => {
    const canceled = {
      kind: "failed",
      code: "CANCELED",
      issue: "PDF extraction was canceled.",
    } as const;
    if (signal.aborted) return resolve(canceled);
    const source = import.meta.url.endsWith(".ts");
    const entry = fileURLToPath(
      new URL(source ? "./pdf-worker.ts" : "./pdf-worker.js", import.meta.url),
    );
    const child = fork(entry, [], {
      execArgv: [
        ...(source ? ["--import", import.meta.resolve("tsx")] : []),
        source ? "--max-old-space-size=384" : "--max-old-space-size=256",
      ],
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env:
        process.platform === "win32"
          ? { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR }
          : {},
    });
    let result: Outcome | undefined;
    let ocrTimer: NodeJS.Timeout | undefined;
    function finish(outcome: Outcome) {
      if (result) return;
      result = outcome;
      clearTimeout(timer);
      clearTimeout(ocrTimer);
      signal.removeEventListener("abort", abort);
      child.kill();
    }
    const abort = () => finish(canceled);
    const timer = setTimeout(
      () =>
        finish({
          kind: "failed",
          code: "EXTRACTION_TIMEOUT",
          issue:
            "PDF extraction timed out. Try a smaller or clearer statement.",
        }),
      limits.attemptMs,
    );
    signal.addEventListener("abort", abort, { once: true });
    child.on(
      "message",
      (
        message:
          | Outcome
          | {
              kind: "progress";
              page: number;
              pages: number;
              stage: PdfProgressStage;
            },
      ) => {
        if (result) return;
        if (message.kind === "progress") {
          clearTimeout(ocrTimer);
          if (message.stage === "ocr")
            ocrTimer = setTimeout(
              () =>
                finish({
                  kind: "failed",
                  code: "OCR_TIMEOUT",
                  issue:
                    "OCR timed out on page " +
                    message.page +
                    ". Try a clearer or smaller scan.",
                }),
              limits.ocrPageMs,
            );
          progress(message.page, message.pages, message.stage);
        } else finish(message);
      },
    );
    child.on("error", () =>
      finish({
        kind: "failed",
        code: "WORKER_UNAVAILABLE",
        issue: "The PDF worker is unavailable. Try again shortly.",
      }),
    );
    child.once("close", () => {
      clearTimeout(timer);
      clearTimeout(ocrTimer);
      signal.removeEventListener("abort", abort);
      resolve(
        result ?? {
          kind: "failed",
          code: "WORKER_EXITED",
          issue:
            "The PDF worker exited before it finished. Try a smaller statement.",
        },
      );
    });
    child.send({ raw, password, limits }, (error) => {
      if (error)
        finish({
          kind: "failed",
          code: "WORKER_HANDOFF_FAILED",
          issue: "The PDF could not be sent to the extraction worker.",
        });
    });
  });
}
