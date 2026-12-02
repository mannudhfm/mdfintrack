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
  ReviewRow,
  StatementContext,
} from "@/features/statement-import/import-review";
import type { StatementSpec } from "@/features/statement-import/statement-fixtures";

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
  budget: Omit<BudgetView, "transactions" | "rows"> & {
    rows: Omit<BudgetView["rows"][number], "transactions" | "category">[];
  };
  accounts: ({ id: string } & AccountPosition)[];
  recent: Transaction[];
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
  daily: ({ date: string } & FinancialSummary)[];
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
  | { state: "completed"; context: StatementContext; rows: ReviewRow[] }
  | { state: "empty" | "failed"; message: string };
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
