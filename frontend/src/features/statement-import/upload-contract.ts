export type StatementFormat = "csv" | "xlsx";
export const STATEMENT_MAX_BYTES = 4 * 1024 * 1024;
export const STATEMENT_MAX_ROWS = 2000;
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
  dateOrder: "unambiguous" | "day-first" | "month-first";
  columns: Partial<Record<MappingField, number>>;
};

export type SheetPreview = {
  name: string;
  rowCount: number;
  width: number;
  rows: { number: number; cells: string[] }[];
  mapping: StatementMapping;
};
export type UploadPreview = {
  uploadId: string;
  sheets: SheetPreview[];
};
export type ExtractionSummary = {
  extracted: number;
  rejected: { row: number; message: string }[];
  warnings: string[];
};
