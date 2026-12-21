import { z } from "zod";
import {
  apiError,
  workspaceApi,
  type ApiEnvelope,
  type Receipt,
  type RemoteRequest,
} from "./api";
import {
  datasetSchema,
  monthSchema,
  type Account,
  type DateRange,
  type FinancialSummary,
  type FinancialPreferences,
  type Transaction,
  type ExpenseScope,
} from "@/features/financial/model";
import type { summarizeAccount } from "@/features/financial/calculations";
import type {
  budgetOverview,
  listOccurrences,
  loanObligations,
} from "@/features/financial/planning-calculations";
import type {
  makeReport,
  reportInsights,
  ReportType,
} from "@/features/planning/report-data";
import type {
  Duplicate,
  ReviewRow,
  StatementContext,
} from "@/features/statement-import/import-review";
import type { StatementSpec } from "@/features/statement-import/statement-fixtures";
import type {
  ExtractionSummary,
  PdfJobStatus,
  SpreadsheetFormat,
  StatementMapping,
  UploadPreview,
} from "@/features/statement-import/upload-contract";

import type {
  SavedPdfProgress,
  SavedPdfReview,
  SavedPdfSummary,
} from "@/features/statement-import/saved-pdf-contract";

const projection = z.object({
  revision: z.number().int().nonnegative().safe(),
  data: z.object({ dataset: datasetSchema, month: monthSchema.nullable() }),
});
export type Projection = z.infer<typeof projection>;
export type AccountPosition = ReturnType<typeof summarizeAccount>;
export type BudgetView = ReturnType<typeof budgetOverview>;
type TotalCategory = { id: string; amount: number; count: number };
export type Settings = {
  appearance: {
    theme: "dark" | "light" | "system";
    sidebar: "expanded" | "collapsed";
  };
  financial: FinancialPreferences;
  month: string | null;
};
export type DashboardView = {
  month: string;
  summary: FinancialSummary;
  contributions: number;
  spending: Record<ExpenseScope, TotalCategory[]>;
  outstanding: number;
  vendors: { id: string; pending: number }[];
  events: {
    id: string;
    spent: number;
    monthly: number;
    allocated: number;
    allocatedActual: number;
  }[];
  budget: Omit<BudgetView, "transactions" | "rows"> & {
    rows: Omit<BudgetView["rows"][number], "transactions" | "category">[];
  };
  accounts: ({ id: string } & AccountPosition)[];
  recent: Transaction[];
  related: Transaction[];
  trend: ({ month: string } & FinancialSummary)[];
  obligations: {
    recurring: ReturnType<typeof listOccurrences>;
    loans: ReturnType<typeof loanObligations>;
  };
};
export type MonthlyView = {
  range: DateRange;
  previous: DateRange;
  totals: FinancialSummary;
  prior: FinancialSummary;
  categories: TotalCategory[];
  priorCategories: TotalCategory[];
  entryCount: number;
  priorCount: number;
  full: FinancialSummary;
  contributions: number;
  essential: number;
  discretionary: number;
  largest: { merchant: string; amountInPaise: number } | null;
  history: ({ month: string } & FinancialSummary)[];
  daily: ({
    date: string;
    spendingRows: number;
    hasExpense: boolean;
  } & FinancialSummary)[];
};
export type ReportsView = {
  type: ReportType;
  range: DateRange;
  report: ReturnType<typeof makeReport>;
  insights: ReturnType<typeof reportInsights>;
};
export type LedgerPage = {
  items: Transaction[];
  related: Transaction[];
  summary: FinancialSummary;
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};
export type QueryParams = Record<string, string | number | undefined>;
export type ReviewResponse =
  | {
      state: "completed";
      context: StatementContext;
      rows: (ReviewRow & { duplicate: Duplicate })[];
      summary?: ExtractionSummary;
    }
  | { state: "empty" | "failed"; message: string; summary?: ExtractionSummary };
type WriteArgs = { request: RemoteRequest; revision: number; key: string };
export type BackupImpact = {
  counts: Record<string, number>;
  totals: FinancialSummary;
  planned: number;
  remaining: number;
};
export type BackupPreview = {
  mode: "migrate" | "restore";
  destination: string;
  month: string;
  fingerprint: string;
  eligible: boolean;
  previouslyMigrated: boolean;
  incoming: BackupImpact;
  current: BackupImpact;
};
const ledgerTags = [
  "Ledger",
  "Accounts",
  "Dashboard",
  "Monthly",
  "Budgets",
  "Reports",
] as const;
function affected(url: string) {
  const domain = url.split("/")[0];
  switch (domain) {
    case "accounts":
    case "categories":
    case "transactions":
    case "transfers":
    case "credit-card-repayments":
    case "refunds":
    case "events":
    case "imports":
    case "loans":
    case "recurring":
    case "savings":
      return ["WorkspaceView", ...ledgerTags] as const;
    case "budgets":
      return ["WorkspaceView", "Dashboard", "Budgets", "Reports"] as const;
    case "settings":
      return [
        "WorkspaceView",
        "Settings",
        "Dashboard",
        "Budgets",
        "Reports",
      ] as const;
    case "merchant-rules":
      return ["WorkspaceView"] as const;
    default:
      return ["WorkspaceView", ...ledgerTags, "Settings"] as const;
  }
}
const csv = (response: Response) =>
  response.ok ? response.text() : response.json();
export const financeApi = workspaceApi.injectEndpoints({
  endpoints: (builder) => ({
    projection: builder.query<Projection, "include" | "omit">({
      query: (ledger) => ({ url: "workspace/view", params: { ledger } }),
      transformResponse: (body: unknown) => projection.parse(body),
      providesTags: ["WorkspaceView"],
    }),
    transactions: builder.query<ApiEnvelope<LedgerPage>, QueryParams>({
      query: (params) => ({ url: "transactions", params }),
      providesTags: ["Ledger"],
    }),
    accountHistory: builder.query<
      ApiEnvelope<LedgerPage>,
      { id: string; page: number }
    >({
      query: ({ id, page }) => ({
        url: "accounts/" + encodeURIComponent(id) + "/transactions",
        params: { page, pageSize: 20 },
      }),
      providesTags: ["Accounts", "Ledger"],
    }),
    accountPositions: builder.query<
      ApiEnvelope<{ account: Account; balance: AccountPosition }[]>,
      void
    >({
      query: () => "accounts",
      providesTags: ["Accounts"],
    }),
    dashboard: builder.query<ApiEnvelope<DashboardView>, string>({
      query: (month) => ({ url: "dashboard", params: { month } }),
      providesTags: ["Dashboard"],
    }),
    monthly: builder.query<
      ApiEnvelope<MonthlyView>,
      { month?: string; from?: string; to?: string; scope: ExpenseScope }
    >({
      query: (params) => ({ url: "reports/monthly-expenses", params }),
      providesTags: ["Monthly"],
    }),
    reminders: builder.query<
      ApiEnvelope<{ id: string; text: string; path: string }[]>,
      string
    >({
      query: (month) => ({ url: "reminders", params: { month } }),
      providesTags: ["WorkspaceView"],
    }),
    savedPdf: builder.query<SavedPdfSummary | null, void>({
      query: () => "imports/saved-pdf",
    }),
    resumePdf: builder.mutation<
      { review: SavedPdfReview; job: PdfJobStatus },
      string
    >({
      query: (id) => ({
        url: "imports/saved-pdf/" + encodeURIComponent(id) + "/resume",
        method: "POST",
      }),
    }),
    savePdf: builder.mutation<
      SavedPdfSummary,
      {
        id: string;
        version: number;
        requestId: string;
        progress: SavedPdfProgress;
      }
    >({
      query: ({ id, ...body }) => ({
        url: "imports/saved-pdf/" + encodeURIComponent(id),
        method: "PATCH",
        body,
      }),
    }),
    deleteSavedPdf: builder.mutation<
      void,
      Pick<SavedPdfSummary, "id" | "version">
    >({
      query: ({ id, version }) => ({
        url: "imports/saved-pdf/" + encodeURIComponent(id),
        method: "DELETE",
        body: { version },
      }),
    }),
    uploadStatement: builder.mutation<
      UploadPreview,
      {
        file: File;
        format: SpreadsheetFormat;
        spec: StatementSpec;
      }
    >({
      query: ({
        file,
        format,
        spec: { accountId, institution, period, type },
      }) => ({
        url: "imports/extract",
        method: "POST",
        params: { format, accountId, institution, period, type },
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      }),
    }),
    reviewStatement: builder.mutation<
      ApiEnvelope<ReviewResponse>,
      {
        id: string;
        mapping: StatementMapping;
        destinationAccountId?: string;
        acknowledgeAccountMismatch?: boolean;
      }
    >({
      query: ({ id, mapping, ...destination }) => ({
        url: "imports/extract/" + encodeURIComponent(id) + "/review",
        method: "POST",
        body: { ...mapping, ...destination },
      }),
    }),
    discardStatement: builder.mutation<void, string>({
      query: (id) => ({
        url: "imports/extract/" + encodeURIComponent(id),
        method: "DELETE",
      }),
    }),
    budgets: builder.query<ApiEnvelope<BudgetView>, string>({
      query: (month) => ({ url: "budgets", params: { month } }),
      providesTags: ["Budgets"],
    }),
    report: builder.query<ApiEnvelope<ReportsView>, QueryParams>({
      query: (params) => ({ url: "reports", params }),
      providesTags: ["Reports"],
    }),
    reportCsv: builder.mutation<string, QueryParams>({
      query: (params) => ({
        url: "reports/export",
        params,
        responseHandler: csv,
      }),
    }),
    transactionsCsv: builder.mutation<string, QueryParams>({
      query: (params) => ({
        url: "reports/transactions.csv",
        params,
        responseHandler: csv,
      }),
    }),
    settings: builder.query<ApiEnvelope<Settings>, void>({
      query: () => "settings",
      providesTags: ["Settings"],
    }),
    review: builder.mutation<ApiEnvelope<ReviewResponse>, StatementSpec>({
      query: (body) => ({ url: "imports/review", method: "POST", body }),
    }),
    previewBackup: builder.mutation<
      ApiEnvelope<BackupPreview>,
      { mode: "migrate" | "restore"; backup: unknown }
    >({
      query: (body) => ({
        url: "workspace/data/preview",
        method: "POST",
        body,
      }),
    }),
    exportBackup: builder.mutation<ApiEnvelope<unknown>, void>({
      query: () => "workspace/data/backup",
    }),
    reauthenticate: builder.mutation<
      { authenticatedAt: string },
      { currentPassword: string }
    >({
      query: (body) => ({ url: "auth/reauthenticate", method: "POST", body }),
    }),
    saveFinancial: builder.mutation<Receipt, WriteArgs>({
      query: ({ request, revision, key }) => ({
        ...request,
        headers: { "If-Match": String(revision), "Idempotency-Key": key },
      }),
      invalidatesTags: (value, error, { request }) =>
        value || apiError(error).status === 412
          ? [...affected(request.url)]
          : [],
    }),
  }),
});
