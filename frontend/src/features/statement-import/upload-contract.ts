export type SpreadsheetFormat = "csv" | "xlsx";
export type StatementFormat = SpreadsheetFormat | "pdf";
export const STATEMENT_MAX_BYTES = 4 * 1024 * 1024;
export const STATEMENT_MAX_ROWS = 2000;
export const PDF_MAX_PAGES = 20;
export type PdfSource = { page: number; line: number; method: "text" | "ocr" };
export type PdfProgressStage = "opening" | "text" | "ocr" | "layout";
export type PdfLayout = {
  parser: string;
  institutionHint?: string;
  pages: number;
  ocrPages: number[];
  omittedPages: number[];
};
export const mappingFields = [
  "date",
  "valueDate",
  "description",
  "debit",
  "credit",
  "amount",
  "indicator",
  "reference",
  "balance",
  "currency",
] as const;
export type MappingField = (typeof mappingFields)[number];
export type StatementMapping = {
  sheet: number;
  header: number;
  firstRow?: number;
  lastRow?: number;
  dateOrder: "unambiguous" | "day-first" | "month-first";
  columns: Partial<Record<MappingField, number>>;
};

export type SheetPreview = {
  name: string;
  rowCount: number;
  width: number;
  rows: { number: number; cells: string[]; source?: PdfSource }[];
  mapping: StatementMapping;
};
export type UploadPreview = {
  uploadId: string;
  sheets: SheetPreview[];
  pdf?: PdfLayout;
};
export type PdfJobStatus =
  | {
      id: string;
      state: "extracting";
      page: number;
      pages: number;
      stage: PdfProgressStage;
    }
  | { id: string; state: "password"; incorrect: boolean; attemptsLeft: number }
  | { id: string; state: "ready"; preview: UploadPreview }
  | { id: string; state: "failed"; issue: string };
export type ExtractionSummary = {
  extracted: number;
  rejected: { row: number; message: string; source?: PdfSource }[];
  warnings: string[];
};
