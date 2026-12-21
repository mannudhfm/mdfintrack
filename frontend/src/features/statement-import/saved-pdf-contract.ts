import type { StatementMapping } from "./upload-contract.js";
import type { StatementSpec } from "./statement-fixtures.js";
import type { ReviewRow } from "./import-review.js";

export type SavedPdfEdit = Pick<
  ReviewRow,
  | "rowId"
  | "selected"
  | "excluded"
  | "classStatus"
  | "type"
  | "categoryId"
  | "subcategoryId"
  | "eventId"
  | "counterpartId"
  | "originalId"
  | "rememberMerchant"
  | "keepSeparate"
> & {
  anchor: string;
  merchant?: string;
};

export type SavedPdfProgress = {
  accountId: string;
  mapping?: StatementMapping;
  reviewRevision?: number;
  edits: SavedPdfEdit[];
};

export type SavedPdfSummary = {
  id: string;
  version: number;
  fileName: string;
  accountId: string;
  selectedCount: number;
  savedAt: string;
  expiresAt: string;
  unreadable?: boolean;
};

export type SavedPdfReview = {
  summary: SavedPdfSummary;
  spec: StatementSpec;
  progress: SavedPdfProgress;
};
