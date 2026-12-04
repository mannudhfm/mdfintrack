import { Worker } from "node:worker_threads";
import type { SpreadsheetFormat } from "../../../frontend/src/features/statement-import/upload-contract.js";
import { StatementError, type Table } from "./table.js";

export function extractStatement(
  format: SpreadsheetFormat,
  raw: Buffer,
  signal?: AbortSignal,
  timeoutMs = 7000,
) {
  return new Promise<Table[]>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new StatementError("Statement extraction was canceled."));
      return;
    }
    const source = import.meta.url.endsWith(".ts");
    const entry = new URL(
      source ? "./worker.ts" : "./worker.js",
      import.meta.url,
    );
    const loader =
      "const {workerData}=require('node:worker_threads'); import(workerData.loader).then(m=>m.tsImport(workerData.entry,workerData.entry)).catch(error=>{throw error});";
    const worker = new Worker(source ? loader : entry, {
      eval: source,
      workerData: {
        format,
        raw,
        entry: entry.href,
        loader: source ? import.meta.resolve("tsx/esm/api") : undefined,
      },
      execArgv: [],
      resourceLimits: {
        maxOldGenerationSizeMb: 96,
        maxYoungGenerationSizeMb: 16,
        stackSizeMb: 4,
      },
    });
    const timer = setTimeout(
      () => fail("Statement extraction timed out. Try a smaller file."),
      timeoutMs,
    );
    let settled = false;
    function finish() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", canceled);
      void worker.terminate();
    }
    function fail(message: string) {
      finish();
      reject(new StatementError(message));
    }
    const canceled = () => fail("Statement extraction was canceled.");
    signal?.addEventListener("abort", canceled, { once: true });
    worker.once("message", (reply: { tables?: Table[]; issue?: string }) => {
      if (reply.tables) {
        finish();
        resolve(reply.tables);
      } else fail(reply.issue ?? "The statement could not be extracted.");
    });
    worker.once("error", () =>
      fail("The statement could not be extracted within the parser limits."),
    );
    worker.once("exit", () =>
      fail("The statement parser exited before producing a result."),
    );
  });
}
