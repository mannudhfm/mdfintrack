import { randomUUID } from "node:crypto";
import {
  Router,
  type RequestHandler,
  type Request,
  type Response,
} from "express";
import { z } from "zod";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { input, invalid, missing, conflict } from "../http/errors.js";
import type { ApiDocs } from "../http/openapi.js";
import {
  accountSchema,
  categorySchema,
  subcategorySchema,
  transactionSchema,
  dateSchema,
  monthSchema,
  transactionTypes,
  paymentMethods,
  moneySchema,
  applyFinancialCommand,
  summarizeAccount,
  summarizeLedger,
  monthRange,
  withinRange,
  previousRange,
  indexById,
  totalsByCategory,
  affectsAccount,
  offsetPeriod,
  percentageChange,
  budgetOverview,
  listOccurrences,
  loanObligations,
  type Dataset,
  type Transaction,
  type FinancialCommand,
  type DateRange,
} from "./domain.js";
import { type Row, type Tx } from "./rows.js";
import { ledgerPageRows } from "./advanced-rows.js";
import { idField, mutate, readView, snapshot, type Change } from "./service.js";
import { paiseNumber } from "../domain/money.js";
import { transactionCSV } from "../../../frontend/src/features/planning/report-data.js";

export type Guards = { requireAuth: RequestHandler; csrfWrite: RequestHandler };
const names = z.object({ id: idField.optional() });
const accountBody = accountSchema.omit({ id: true }).extend(names.shape);
const categoryBody = categorySchema.omit({ id: true }).extend(names.shape);
const txBody = z.strictObject({
  id: idField.optional(),
  type: z.enum(transactionTypes),
  accountId: idField,
  amountInPaise: moneySchema.min(1),
  date: dateSchema,
  merchant: z.string().trim().max(80).optional(),
  description: z.string().max(500).optional(),
  notes: z.string().max(500).optional(),
  categoryId: idField.optional(),
  subcategoryId: idField.nullable().optional(),
  eventId: idField.nullable().optional(),
  vendorId: idField.nullable().optional(),
  allocationId: idField.nullable().optional(),
  contributionId: idField.nullable().optional(),
  originalTransactionId: idField.optional(),
  destinationAccountId: idField.optional(),
  expenseClassification: z.enum(["essential", "non-essential"]).optional(),
  paymentMethod: z.enum(paymentMethods).optional(),
});
export const postingBody = txBody.omit({ type: true });
export function makeTransaction(
  body: object,
  current?: Transaction,
): Transaction {
  const ts = new Date().toISOString();
  const kind = "type" in body ? body.type : current?.type;
  const combined = {
    merchant: kind === "transfer" ? "Transfer" : undefined,
    description: "",
    notes: "",
    expenseClassification: "essential",
    paymentMethod: "Bank transfer",
    ...current,
    ...body,
    id:
      current?.id ?? ("id" in body ? (body.id ?? randomUUID()) : randomUUID()),
    source: current?.source ?? "manual",
    createdAt: current?.createdAt ?? ts,
    updatedAt: ts,
    editRevision: current?.editRevision ?? 0,
  };
  return input(
    transactionSchema,
    Object.fromEntries(
      Object.entries(combined).filter(([, value]) => value !== null),
    ),
  );
}
const bulk = z.strictObject({ ids: z.array(idField).min(1).max(100) });
const bulkCategory = bulk.extend({ categoryId: idField });
const monthQuery = z.object({ month: monthSchema.optional() });
const scope = z.enum(["all", "regular", "event"]);
const rangeQuery = monthQuery.extend({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  scope: scope.default("all"),
});
const transactionQuery = rangeQuery.extend({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  type: z.enum(transactionTypes).optional(),
  account: idField.optional(),
  category: idField.optional(),
  subcategory: idField.optional(),
  event: idField.optional(),
  batch: idField.optional(),
  vendor: idField.optional(),
  contribution: idField.optional(),
  payment: z.enum(paymentMethods).optional(),
  minPaise: z.coerce.number().int().min(0).max(999999999999).optional(),
  maxPaise: z.coerce.number().int().min(0).max(999999999999).optional(),
  sort: z
    .enum([
      "date",
      "amount",
      "merchant",
      "type",
      "account",
      "category",
      "payment",
      "description",
    ])
    .default("date"),
  direction: z.enum(["asc", "desc"]).default("desc"),
});
export function todayInIndia(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"]
    .map((name) => parts.find((part) => part.type === name)?.value)
    .join("-");
}
export function pathId(req: Request, name = "id") {
  return input(idField, req.params[name]);
}
export function findOwned<T extends { id: string }>(
  rows: readonly T[],
  id: string,
) {
  const found = rows.find((row) => row.id === id);
  if (!found) throw missing();
  return found;
}
export function coreCommand(
  data: Dataset,
  action: FinancialCommand,
  result?: object,
): Change {
  const next = applyFinancialCommand(data, action);
  return typeof next === "string" ? next : { ...next, result };
}
function fresh<T extends { id: string }>(rows: readonly T[], row: T) {
  if (rows.some((item) => item.id === row.id))
    throw conflict("That record ID already exists.");
  return row;
}
function dateRange(query: z.infer<typeof rangeQuery>): DateRange {
  if (Boolean(query.from) !== Boolean(query.to))
    throw invalid("Provide both from and to.");
  const range =
    query.from && query.to
      ? { from: query.from, to: query.to }
      : monthRange(query.month ?? todayInIndia().slice(0, 7));
  if (
    range.from > range.to ||
    (Date.parse(range.to) - Date.parse(range.from)) / 86400000 > 366
  )
    throw invalid("Choose an ordered date range of up to 367 days.");
  return range;
}
async function pageLedger(
  tx: Tx,
  workspace: string,
  query: z.infer<typeof transactionQuery>,
  exportAll = false,
) {
  if (
    (query.from && query.to && query.from > query.to) ||
    (query.minPaise !== undefined &&
      query.maxPaise !== undefined &&
      query.minPaise > query.maxPaise)
  )
    throw invalid("Choose an ordered range.");
  const filters = [Prisma.sql`t.workspace_id=${workspace}::uuid`];
  const conditions: [unknown, Prisma.Sql][] = [
    [query.type, Prisma.sql`t.kind=${query.type ?? ""}`],
    [
      query.account,
      Prisma.sql`(t.account_id=${query.account ?? ""} OR t.destination_account_id=${query.account ?? ""})`,
    ],
    [
      query.category,
      Prisma.sql`COALESCE(o.category_id,t.category_id)=${query.category ?? ""}`,
    ],
    [
      query.subcategory,
      Prisma.sql`COALESCE(o.subcategory_id,t.subcategory_id)=${query.subcategory ?? ""}`,
    ],
    [
      query.event,
      Prisma.sql`COALESCE(o.event_id,t.event_id)=${query.event ?? ""}`,
    ],
    [
      query.vendor,
      Prisma.sql`COALESCE(o.vendor_id,t.vendor_id)=${query.vendor ?? ""}`,
    ],
    [
      query.contribution,
      Prisma.sql`t.contribution_id=${query.contribution ?? ""}`,
    ],
    [
      query.batch,
      Prisma.sql`EXISTS(SELECT 1 FROM import_row r WHERE r.workspace_id=t.workspace_id AND r.transaction_id=t.id AND r.batch_id=${query.batch ?? ""})`,
    ],
    [query.payment, Prisma.sql`t.payment_method=${query.payment ?? ""}`],
    [
      query.minPaise !== undefined,
      Prisma.sql`t.amount_in_paise>=${query.minPaise ?? 0}::bigint`,
    ],
    [
      query.maxPaise !== undefined,
      Prisma.sql`t.amount_in_paise<=${query.maxPaise ?? 0}::bigint`,
    ],
  ];
  for (const [enabled, clause] of conditions) if (enabled) filters.push(clause);
  const month =
    query.month && !query.from && !query.to
      ? monthRange(query.month)
      : undefined;
  const from = query.from ?? month?.from,
    to = query.to ?? month?.to;
  if (from) filters.push(Prisma.sql`t.posting_date>=${from}::date`);
  if (to) filters.push(Prisma.sql`t.posting_date<=${to}::date`);
  if (query.scope !== "all")
    filters.push(
      Prisma.sql`t.kind IN ('expense','refund') AND (COALESCE(o.event_id,t.event_id) IS NOT NULL)=${query.scope === "event"}`,
    );
  if (query.search)
    filters.push(
      Prisma.sql`(strpos(lower(t.merchant),lower(${query.search}))>0 OR strpos(lower(t.description),lower(${query.search}))>0 OR strpos(lower(t.notes),lower(${query.search}))>0)`,
    );
  const filter = Prisma.sql`FROM ledger_transaction t
    LEFT JOIN LATERAL (
      SELECT original.category_id, original.subcategory_id, original.event_id, original.vendor_id
      FROM ledger_transaction original
      WHERE t.kind='refund' AND original.workspace_id=t.workspace_id
        AND original.id=t.original_transaction_id
      LIMIT 1
    ) o ON true
    LEFT JOIN account a ON a.workspace_id=t.workspace_id AND a.id=t.account_id
    LEFT JOIN category c ON c.workspace_id=t.workspace_id AND c.id=COALESCE(o.category_id,t.category_id)
    WHERE ${Prisma.join(filters, " AND ")}`;
  const sort = Prisma.raw(
    {
      date: "t.posting_date",
      amount: "t.amount_in_paise",
      merchant: "lower(t.merchant)",
      type: "t.kind",
      account: "lower(a.name)",
      category: "lower(c.name)",
      payment: "t.payment_method",
      description: "lower(t.description)",
    }[query.sort],
  );
  const direction = Prisma.raw(query.direction === "asc" ? "ASC" : "DESC");
  const order = Prisma.sql`ORDER BY ${sort} ${direction} NULLS LAST,t.created_at DESC,t.id ASC`;
  if (exportAll) {
    const matched = await tx.$queryRaw<Row[]>`SELECT t.* ${filter} ${order}`;
    return {
      items: await ledgerPageRows(tx, workspace, matched),
      related: [],
      summary: undefined,
      pagination: undefined,
    };
  }
  const [count] = await tx.$queryRaw<
    { total: number; income: string; regular: string; event: string }[]
  >`SELECT COUNT(*)::integer total,
    COALESCE(SUM(t.amount_in_paise) FILTER (WHERE t.kind='income'),0)::text income,
    COALESCE(SUM(CASE WHEN t.kind='refund' THEN -t.amount_in_paise ELSE t.amount_in_paise END)
      FILTER (WHERE t.kind IN ('expense','refund') AND COALESCE(o.event_id,t.event_id) IS NULL),0)::text regular,
    COALESCE(SUM(CASE WHEN t.kind='refund' THEN -t.amount_in_paise ELSE t.amount_in_paise END)
      FILTER (WHERE t.kind IN ('expense','refund') AND COALESCE(o.event_id,t.event_id) IS NOT NULL),0)::text event
    ${filter}`;
  const rows = await tx.$queryRaw<Row[]>`SELECT t.* ${filter} ${order}
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;
  const total = count?.total ?? 0;
  const income = paiseNumber(count?.income ?? "0"),
    regular = paiseNumber(count?.regular ?? "0"),
    event = paiseNumber(count?.event ?? "0");
  const ids = rows.flatMap((row) =>
    typeof row.id === "string" ? [row.id] : [],
  );
  const originals = rows.flatMap((row) =>
    typeof row.original_transaction_id === "string"
      ? [row.original_transaction_id]
      : [],
  );
  const lookup = [...new Set([...ids, ...originals])];
  const dependencies = ids.length
    ? await tx.$queryRaw<Row[]>`
    SELECT * FROM ledger_transaction WHERE workspace_id=${workspace}::uuid
      AND (id IN (${Prisma.join(lookup)}) OR original_transaction_id IN (${Prisma.join(lookup)}))
      AND id NOT IN (${Prisma.join(ids)})
  `
    : [];
  return {
    items: await ledgerPageRows(tx, workspace, rows),
    related: await ledgerPageRows(tx, workspace, dependencies),
    summary: {
      income,
      regular,
      event,
      expenses: regular + event,
      surplus: income - regular - event,
    },
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    },
  };
}

export function financeRoutes(
  router: Router,
  db: PrismaClient,
  guards: Guards,
  docs: ApiDocs,
) {
  const read = (
    path: string,
    description: string,
    handler: (req: Request, tx: Tx, workspace: string) => Promise<unknown>,
    query?: string[],
  ) => {
    router.get(path, guards.requireAuth, async (req, res) => {
      res.json(
        await readView(db, res, (tx, workspace) => handler(req, tx, workspace)),
      );
    });
    docs.add(path.replace(/:([\w]+)/g, "{$1}"), "get", description, {
      private: true,
      query,
    });
  };
  const write = <S extends z.ZodType>(
    method: "post" | "patch" | "delete",
    path: string,
    description: string,
    schema: S | undefined,
    handler: (
      data: Dataset,
      body: z.output<S>,
      req: Request,
      res: Response,
    ) => Change,
    status = 200,
  ) => {
    router[method](
      path,
      guards.requireAuth,
      guards.csrfWrite,
      async (req, res) => {
        const body = schema ? input(schema, req.body) : undefined;
        await mutate(
          db,
          req,
          res,
          method.toUpperCase() + " " + path,
          body,
          (data) => handler(data, body as z.output<S>, req, res),
          status,
        );
      },
    );
    docs.add(path.replace(/:([\w]+)/g, "{$1}"), method, description, {
      private: true,
      csrf: true,
      idempotent: true,
      status,
      body: schema,
    });
  };
  const view =
    (handler: (data: Dataset, req: Request) => unknown) =>
    async (req: Request, tx: Tx, workspace: string) =>
      handler((await snapshot(tx, workspace)).data, req);
  return { read, write, view };
}

export function coreApi(db: PrismaClient, guards: Guards, docs: ApiDocs) {
  const router = Router();
  const { read, write, view } = financeRoutes(router, db, guards, docs);
  const queryKeys = Object.keys(transactionQuery.shape);
  router.get(
    "/reports/transactions.csv",
    guards.requireAuth,
    async (req, res) => {
      const query = input(transactionQuery, req.query);
      const { data } = await readView(db, res, (tx, workspace) =>
        pageLedger(tx, workspace, query, true),
      );
      res
        .set(
          "Content-Disposition",
          'attachment; filename="md-fintrack-transactions.csv"',
        )
        .type("text/csv")
        .send(
          transactionCSV(data.items.map((row) => transactionSchema.parse(row))),
        );
    },
  );
  docs.add(
    "/reports/transactions.csv",
    "get",
    "Download matching ledger transactions as CSV",
    { private: true, query: queryKeys, contentType: "text/csv" },
  );
  read(
    "/workspace/view",
    "Read the workspace dataset or its reference records",
    async (req, tx, workspace) => {
      const { ledger } = input(
        z.object({ ledger: z.enum(["include", "omit"]).default("include") }),
        req.query,
      );
      const current = await snapshot(tx, workspace, ledger === "include");
      return { dataset: current.data, month: current.month ?? null };
    },
    ["ledger"],
  );
  read(
    "/workspace",
    "Read workspace identity and ledger revision",
    async (_req, tx, workspace) =>
      tx.workspace.findUniqueOrThrow({
        where: { id: workspace },
        select: { id: true, name: true, currency: true, timezone: true },
      }),
  );
  read(
    "/accounts",
    "List accounts and ledger balances",
    view((data) =>
      data.accounts.map((account) => ({
        account,
        balance: summarizeAccount(account, data.transactions),
      })),
    ),
  );
  read(
    "/accounts/:id",
    "Read an account and its balance",
    view((data, req) => {
      const account = findOwned(data.accounts, pathId(req)),
        balance = summarizeAccount(account, data.transactions);
      return {
        account,
        balance,
        creditUtilization: account.creditLimit
          ? (balance.outstanding / account.creditLimit) * 100
          : null,
      };
    }),
  );
  read(
    "/accounts/:id/transactions",
    "List account transaction history",
    async (req, tx, workspace) => {
      const id = pathId(req);
      const account = await tx.account.findFirst({
        where: { workspace_id: workspace, id },
        select: { id: true },
      });
      if (!account) throw missing();
      return pageLedger(tx, workspace, {
        ...input(transactionQuery, req.query),
        account: id,
      });
    },
    queryKeys,
  );
  write(
    "post",
    "/accounts",
    "Create an account",
    accountBody,
    (data, body) => {
      const account = fresh(data.accounts, {
        ...body,
        id: body.id ?? randomUUID(),
      });
      return coreCommand(
        data,
        { kind: "save-account", account },
        { id: account.id, account },
      );
    },
    201,
  );
  write(
    "patch",
    "/accounts/:id",
    "Update, archive or restore an account",
    accountBody.omit({ id: true }).partial(),
    (data, body, req) => {
      const account = { ...findOwned(data.accounts, pathId(req)), ...body };
      return coreCommand(
        data,
        { kind: "save-account", account },
        { id: account.id, account },
      );
    },
  );
  read(
    "/categories",
    "List categories and subcategories",
    view((data) => data.categories),
  );
  read(
    "/categories/:id",
    "Read a category and its subcategories",
    view((data, req) => findOwned(data.categories, pathId(req))),
  );
  write(
    "post",
    "/categories",
    "Create a category",
    categoryBody,
    (data, body) => {
      const category = fresh(data.categories, {
        ...body,
        id: body.id ?? randomUUID(),
      });
      return coreCommand(
        data,
        { kind: "save-category", category },
        { id: category.id, category },
      );
    },
    201,
  );
  write(
    "patch",
    "/categories/:id",
    "Update, archive or restore a category",
    categoryBody.omit({ id: true }).partial(),
    (data, body, req) => {
      const category = { ...findOwned(data.categories, pathId(req)), ...body };
      return coreCommand(
        data,
        { kind: "save-category", category },
        { id: category.id, category },
      );
    },
  );
  write(
    "post",
    "/categories/:id/subcategories",
    "Create a subcategory",
    subcategorySchema.omit({ id: true }).extend(names.shape),
    (data, body, req) => {
      const category = findOwned(data.categories, pathId(req));
      const sub = fresh(category.subcategories, {
        ...body,
        id: body.id ?? randomUUID(),
      });
      return coreCommand(
        data,
        {
          kind: "save-category",
          category: {
            ...category,
            subcategories: [...category.subcategories, sub],
          },
        },
        { id: sub.id, subcategory: sub },
      );
    },
    201,
  );
  write(
    "patch",
    "/categories/:id/subcategories/:subId",
    "Update, archive or restore a subcategory",
    subcategorySchema.omit({ id: true }).partial(),
    (data, body, req) => {
      const category = findOwned(data.categories, pathId(req)),
        current = findOwned(category.subcategories, pathId(req, "subId"));
      const sub = { ...current, ...body };
      return coreCommand(
        data,
        {
          kind: "save-category",
          category: {
            ...category,
            subcategories: category.subcategories.map((row) =>
              row.id === sub.id ? sub : row,
            ),
          },
        },
        { id: sub.id, subcategory: sub },
      );
    },
  );
  read(
    "/transactions",
    "List filtered ledger transactions with pagination",
    async (req, tx, workspace) =>
      pageLedger(tx, workspace, input(transactionQuery, req.query)),
    queryKeys,
  );
  read(
    "/transactions/:id",
    "Read a ledger transaction",
    view((data, req) => findOwned(data.transactions, pathId(req))),
  );
  function add(data: Dataset, body: object) {
    const row = fresh(data.transactions, makeTransaction(body));
    return coreCommand(
      data,
      { kind: "save-transaction", row },
      { id: row.id, transaction: row },
    );
  }
  write("post", "/transactions", "Post a ledger transaction", txBody, add, 201);
  write(
    "patch",
    "/transactions/:id",
    "Edit a ledger transaction",
    txBody.omit({ id: true }).partial(),
    (data, body, req) => {
      const row = makeTransaction(
        body,
        findOwned(data.transactions, pathId(req)),
      );
      return coreCommand(
        data,
        { kind: "save-transaction", row },
        { id: row.id },
      );
    },
  );
  write(
    "delete",
    "/transactions/:id",
    "Delete a transaction while protecting its dependencies",
    undefined,
    (data, _body, req) => {
      const row = findOwned(data.transactions, pathId(req));
      return coreCommand(
        data,
        { kind: "delete-transactions", ids: [row.id] },
        { id: row.id },
      );
    },
  );
  write(
    "post",
    "/transactions/:id/duplicate",
    "Duplicate a ledger transaction",
    txBody.omit({ id: true }).partial(),
    (data, body, req) => {
      const row = findOwned(data.transactions, pathId(req));
      return add(data, {
        ...row,
        ...body,
        id: randomUUID(),
        externalId: undefined,
        statement: undefined,
        editRevision: 0,
      });
    },
    201,
  );
  write(
    "post",
    "/transactions/bulk/delete",
    "Delete a group of ledger entries atomically",
    bulk,
    (data, body) => {
      for (const id of body.ids) findOwned(data.transactions, id);
      return coreCommand(data, { kind: "delete-transactions", ids: body.ids });
    },
  );
  write(
    "post",
    "/transactions/bulk/category",
    "Assign a category to compatible entries",
    bulkCategory,
    (data, body) => {
      for (const id of body.ids) findOwned(data.transactions, id);
      findOwned(data.categories, body.categoryId);
      return coreCommand(data, { kind: "assign-category", ...body });
    },
  );
  write(
    "post",
    "/transfers",
    "Transfer between accounts",
    postingBody,
    (data, body) => add(data, { ...body, type: "transfer" }),
    201,
  );
  write(
    "post",
    "/refunds",
    "Post a refund linked to its original expense",
    postingBody,
    (data, body) => add(data, { ...body, type: "refund" }),
    201,
  );
  write(
    "post",
    "/credit-card-repayments",
    "Post a credit card repayment as a transfer",
    postingBody,
    (data, body) => {
      const source = findOwned(data.accounts, body.accountId),
        target = findOwned(data.accounts, body.destinationAccountId ?? "");
      if (
        target.type !== "credit" ||
        source.type === "credit" ||
        source.type === "loan"
      )
        throw invalid("Choose an asset account and a credit card.");
      return add(data, { ...body, type: "transfer" });
    },
    201,
  );
  read(
    "/dashboard",
    "Read ledger-backed dashboard summaries",
    view((data, req) => {
      const month =
        input(monthQuery, req.query).month ?? todayInIndia().slice(0, 7);
      const range = monthRange(month),
        index = indexById(data.transactions),
        entries = withinRange(data.transactions, range),
        today = todayInIndia();
      const upcomingRange = monthRange(offsetPeriod(month, 1));
      const budget = budgetOverview(data, month);
      return {
        month,
        summary: summarizeLedger(entries, index),
        budget: {
          budget: budget.budget,
          actual: budget.actual,
          remaining: budget.remaining,
          allocated: budget.allocated,
          status: budget.status,
          rows: budget.rows.map(
            ({ allocation, label, actual, childTotal, status }) => ({
              allocation,
              label,
              actual,
              childTotal,
              status,
            }),
          ),
        },
        accounts: data.accounts
          .filter((account) => !account.archived && account.type !== "loan")
          .map((account) => ({
            id: account.id,
            ...summarizeAccount(account, data.transactions),
          })),
        recent: [...entries]
          .sort(
            (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
          )
          .slice(0, 8),
        trend: Array.from({ length: 6 }, (_, i) => {
          const m = offsetPeriod(month, i - 5);
          return {
            month: m,
            ...summarizeLedger(
              withinRange(data.transactions, monthRange(m)),
              index,
            ),
          };
        }),
        obligations: {
          recurring: listOccurrences(data, upcomingRange, today),
          loans: loanObligations(data, upcomingRange, today),
        },
      };
    }),
    ["month"],
  );
  read(
    "/reports/monthly-expenses",
    "Read period expense, comparison and daily breakdown",
    view((data, req) => {
      const query = input(rangeQuery, req.query),
        range = dateRange(query),
        index = indexById(data.transactions),
        previous =
          query.from && query.to
            ? previousRange(range)
            : monthRange(offsetPeriod(range.from.slice(0, 7), -1));
      const entries = withinRange(data.transactions, range);
      const totals = summarizeLedger(entries, index, query.scope),
        prior = summarizeLedger(
          withinRange(data.transactions, previous),
          index,
          query.scope,
        );
      const days = [...new Set(entries.map((row) => row.date))].sort();
      return {
        range,
        previous,
        totals,
        prior,
        expenseChange: percentageChange(totals.expenses, prior.expenses),
        categories: [...totalsByCategory(entries, index, query.scope)].map(
          ([id, value]) => ({ id, ...value }),
        ),
        priorCategories: [
          ...totalsByCategory(
            withinRange(data.transactions, previous),
            index,
            query.scope,
          ),
        ].map(([id, value]) => ({ id, ...value })),
        daily: days.map((date) => ({
          date,
          ...summarizeLedger(
            entries.filter((row) => row.date === date),
            index,
            query.scope,
          ),
        })),
        accounts: data.accounts.map((account) => ({
          id: account.id,
          count: entries.filter((row) => affectsAccount(row, account.id))
            .length,
        })),
      };
    }),
    Object.keys(rangeQuery.shape),
  );
  return router;
}
