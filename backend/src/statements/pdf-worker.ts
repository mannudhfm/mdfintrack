import { PdfPasswordRequired, readPdf } from "./pdf-document.js";
import type { PdfLimits } from "./pdf-limits.js";
import { StatementError } from "./table.js";

process.once("disconnect", () => process.exit());
process.once(
  "message",
  (input: { raw: Uint8Array; password?: string; limits?: PdfLimits }) => {
    void (async () => {
      try {
        const limits =
          input.limits ?? (await import("./pdf-limits.js")).readPdfLimits();
        const result = await readPdf(
          input.raw,
          input.password,
          (page, pages, stage) => {
            process.send?.({ kind: "progress", page, pages, stage });
          },
          limits,
        );
        const resources = process.resourceUsage();
        process.send?.({
          kind: "ready",
          ...result,
          peakRssKiB: resources.maxRSS,
          cpuMs: Math.round(
            (resources.userCPUTime + resources.systemCPUTime) / 1000,
          ),
        });
      } catch (error) {
        process.send?.(
          error instanceof PdfPasswordRequired
            ? { kind: "password", incorrect: error.incorrect }
            : {
                kind: "failed",
                code:
                  error instanceof StatementError
                    ? "UNREADABLE_DOCUMENT"
                    : "EXTRACTION_FAILED",
                issue:
                  error instanceof StatementError
                    ? error.message
                    : "This PDF could not be read. It may be damaged or use an unsupported layout or encryption format.",
              },
        );
      } finally {
        input.password = undefined;
        input.raw.fill(0);
      }
    })();
  },
);
