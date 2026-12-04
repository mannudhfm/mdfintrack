import { z } from "zod";
import {
  PDF_MAX_PAGES,
  STATEMENT_MAX_BYTES,
  STATEMENT_MAX_ROWS,
} from "../../../frontend/src/features/statement-import/upload-contract.js";

const cap = (maximum: number) =>
  z.number().int().positive().max(maximum).default(maximum);
const limits = z.strictObject({
  uploadBytes: cap(STATEMENT_MAX_BYTES),
  pages: cap(PDF_MAX_PAGES),
  ocrPages: cap(PDF_MAX_PAGES),
  pagePixels: cap(2_500_000),
  totalPixels: cap(50_000_000),
  embeddedImagePixels: cap(16_000_000),
  textCharacters: cap(400_000),
  rows: cap(STATEMENT_MAX_ROWS),
  attemptMs: cap(90_000),
  ocrPageMs: cap(25_000),
  startsPerMinute: cap(5),
  concurrentJobs: z.number().int().min(1).max(2).default(1),
});

export type PdfLimits = z.output<typeof limits>;

export function readPdfLimits(
  value = process.env.MDFINTRACK_PDF_LIMITS,
): PdfLimits {
  try {
    return limits.parse(value ? JSON.parse(value) : {});
  } catch {
    throw new Error(
      "MDFINTRACK_PDF_LIMITS must be a JSON object with supported PDF resource limits.",
    );
  }
}
