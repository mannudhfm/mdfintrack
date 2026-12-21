export type SpreadsheetFormat = "csv" | "xlsx";
export type StatementFormat = SpreadsheetFormat | "pdf";
export const STATEMENT_MAX_BYTES = 4 * 1024 * 1024;
export const STATEMENT_MAX_ROWS = 2000;
export const PDF_MAX_PAGES = 20;
export type PdfSource = {
  page: number;
  line: number;
  method: "text" | "ocr";
  bounds?: [left: number, top: number, right: number, bottom: number];
  end?: { page: number; line: number };
};
export type PdfRegion = {
  page: number;
  firstLine: number;
  lastLine: number;
  reason: "unmapped-layout" | "unassigned-text" | "no-text";
};
export type PdfProgressStage = "opening" | "text" | "ocr" | "layout";
export type PdfLayout = {
  parser: string;
  institutionHint?: string;
  accountLastFour?: string;
  printedPeriod?: { from: string; through: string };
  pages: number;
  ocrPages: number[];
  omittedPages: number[];
  declaredCount?: number;
  conflictingCounts?: boolean;
  declaredTotals?: Partial<Record<"debit" | "credit", string>>;
  conflictingTotals?: boolean;
  diagnostics?: {
    pages: {
      page: number;
      textItems: number;
      ocrAttempted: boolean;
      method: PdfSource["method"];
      tableRegions: number;
      candidates: number;
    }[];
    unparsed: PdfRegion[];
    elapsedMs?: number;
  };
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
  corrections?: StatementCorrection[];
};
export type StatementCorrection = {
  row: number;
  date: string;
  description: string;
  amount: string;
  direction: "debit" | "credit";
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
  analysis?: {
    dateRange?: ExtractionSummary["dateRange"];
    statementPeriod?: ExtractionSummary["dateRange"];
    reconciliation?: NonNullable<ExtractionSummary["completeness"]>["status"];
  };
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
  dateRange?: { from: string; through: string };
  statementPeriod?: { from: string; through: string };
  rejected: {
    row: number;
    rowId?: string;
    message: string;
    source?: PdfSource;
    raw?: Partial<Record<MappingField, string>>;
    correctable?: boolean;
  }[];
  warnings: string[];
  completeness?: {
    status: "reconciled" | "mismatch" | "unverified";
    normalized: number;
    excludedByMapping: number;
    balanceDiscrepancies: number;
    declaredCount?: number;
    declaredDebit?: number;
    declaredCredit?: number;
    debit: number;
    credit: number;
  };
};
