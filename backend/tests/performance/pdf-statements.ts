import { performance } from "node:perf_hooks";
import { extractPdf } from "../../src/statements/pdf-extract.js";
import { pdfStatement } from "../support/pdf-statements.js";

const production = process.argv.includes("--compiled")
  ? new URL("../../dist/backend/src/statements/pdf-extract.js", import.meta.url)
      .href
  : undefined;
const extract: typeof extractPdf = production
  ? (await import(production)).extractPdf
  : extractPdf;

for (const kind of ["text", "scan"] as const) {
  for (const pages of [1, 5, 10, 20]) {
    const bytes = await pdfStatement({
      pages,
      scan: kind === "scan" ? "all" : undefined,
    });
    const start = performance.now();
    let parentPeak = process.memoryUsage.rss();
    const sample = setInterval(() => {
      parentPeak = Math.max(parentPeak, process.memoryUsage.rss());
    }, 50).unref();
    const result = await extract(
      bytes,
      undefined,
      new AbortController().signal,
      () => {},
    );
    clearInterval(sample);
    const elapsedMs = Math.round(performance.now() - start);
    console.log(
      JSON.stringify({
        kind,
        pages,
        bytes: bytes.length,
        elapsedMs,
        state: result.kind,
        ...(result.kind === "ready"
          ? {
              peakWorkerMiB: Math.round(result.peakRssKiB / 1024),
              peakParentMiB: Math.round(parentPeak / 1024 ** 2),
              combinedPeakUpperMiB: Math.round(
                parentPeak / 1024 ** 2 + result.peakRssKiB / 1024,
              ),
              cpuMs: result.cpuMs,
              sourceRows: result.tables[0]?.rows.length,
              omittedPages: result.layout.omittedPages,
            }
          : result.kind === "failed"
            ? { issue: result.issue }
            : {}),
      }),
    );
    if (result.kind !== "ready") process.exitCode = 1;
  }
}
