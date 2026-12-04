import { parentPort, workerData } from "node:worker_threads";
import type { SpreadsheetFormat } from "../../../frontend/src/features/statement-import/upload-contract.js";
import { parseStatement } from "./parsers.js";
import { StatementError } from "./table.js";

const request = workerData as { raw: Uint8Array; format: SpreadsheetFormat };
try {
  const tables = await parseStatement(request.format, Buffer.from(request.raw));
  parentPort?.postMessage({ tables });
} catch (error) {
  parentPort?.postMessage({
    issue:
      error instanceof StatementError
        ? error.message
        : "The statement could not be opened as a supported file.",
  });
}
