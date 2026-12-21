import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { Logger } from "pino";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import { input, invalid, conflict, missing } from "../http/errors.js";
import type { ApiDocs } from "../http/openapi.js";
import {
  allocationSchema,
  amortization,
  budgetOverview,
  categoryBudgetSchema,
  contributionFinancials,
  contributionSchema,
  CONTRIBUTION_CATEGORY,
  dateSchema,
  eventFinancials,
  eventSchema,
  financialPreferencesSchema,
  goalTypes,
  loanOutstanding,
  loanSchema,
  listOccurrences,
  monthRange,
  monthSchema,
  moneySchema,
  monthlyBudgetSchema,
  occurrenceKey,
  recurringSchema,
  reservedSavings,
  availableSavings,
  savingsAllocationSchema,
  savingsGoalSchema,
  vendorFinancials,
  vendorSchema,
  type Dataset,
} from "./domain.js";
import {
  coreCommand,
  financeRoutes,
  findOwned,
  makeTransaction,
  pathId,
  postingBody,
  todayInIndia,
  type Guards,
} from "./core.js";
import {
  idField,
  readView,
  snapshot,
  workspacePreferences,
  type Change,
} from "./service.js";
import { rows, workspacePrefs } from "./rows.js";
import {
  saveRecurring,
  updateOccurrence,
} from "../../../frontend/src/features/planning/recurring-commands.js";
import { allocateSavings } from "../../../frontend/src/features/planning/savings-commands.js";
import {
  recordLoanPayment,
  reverseLoanPayment,
  saveLoan,
} from "../../../frontend/src/features/planning/loan-commands.js";
import { upsert } from "../../../frontend/src/features/planning/helpers.js";
import {
  csvText,
  makeReport,
  periodRange,
  reportInsights,
  reportTransactions,
  reportTypes,
  type Filters,
} from "../../../frontend/src/features/planning/report-data.js";
import { importApi } from "./imports.js";

const optionalId = { id: idField.optional() };
const date = z.object({ month: monthSchema.optional() });
const eventBody = z
  .object(eventSchema.shape)
  .omit({ id: true })
  .extend(optionalId)
  .extend({ allowOverrun: z.boolean().optional() });
const eventAllocationBody = allocationSchema
  .omit({ id: true, eventId: true })
  .extend(optionalId)
  .extend({ allowOverrun: z.boolean().optional() });
const vendorBody = vendorSchema
  .omit({ id: true, eventId: true })
  .extend(optionalId);
const contributionBody = contributionSchema
  .omit({ id: true, eventId: true })
  .extend(optionalId);
const movement = postingBody.omit({
  eventId: true,
  vendorId: true,
  contributionId: true,
  allocationId: true,
});
const recurringBody = recurringSchema.omit({ id: true }).extend(optionalId);
const occurrenceBody = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["skip", "reopen", "unlink"]) }),
  z.strictObject({ action: z.literal("reschedule"), due: dateSchema }),
  z.strictObject({ action: z.literal("link"), transactionId: idField }),
  z.strictObject({ action: z.literal("record"), payment: movement }),
]);
const goalBody = savingsGoalSchema.omit({ id: true }).extend(optionalId);
const reservationBody = savingsAllocationSchema
  .omit({ id: true, goalId: true })
  .extend({ ...optionalId, counterpartId: idField.optional() });
const loanBody = loanSchema.omit({ id: true, liabilityId: true }).extend({
  ...optionalId,
  openingBalance: moneySchema.min(0),
  openingDate: dateSchema,
});
const loanPayment = z.strictObject({
  kind: z.enum(["Disbursement", "EMI", "Prepayment", "Fee"]),
  date: dateSchema,
  due: dateSchema.optional(),
  accountId: idField,
  principal: moneySchema.min(0),
  interest: moneySchema.min(0),
  fee: moneySchema.min(0),
  categoryId: idField.optional(),
  notes: z.string().max(500).default(""),
  match: idField.optional(),
});
const reserve = z.object({
  financial: financialPreferencesSchema
    .partial()
    .extend({ defaultAccount: idField.nullable().optional() })
    .optional(),
  month: monthSchema.nullable().optional(),
  appearance: z
    .strictObject({
      theme: z.enum(["dark", "light", "system"]).optional(),
      sidebar: z.enum(["expanded", "collapsed"]).optional(),
    })
    .optional(),
});
const reportQuery = z.object({
  type: z.enum(reportTypes).default("Income and expenses"),
  period: z
    .enum([
      "Current month",
      "Previous month",
      "Last three months",
      "Last six months",
      "Calendar year",
      "Indian financial year",
      "Custom",
    ])
    .optional(),
  month: monthSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  account: idField.optional(),
  category: idField.optional(),
  subcategory: idField.optional(),
  event: idField.optional(),
  transactionType: z
    .enum(["expense", "income", "transfer", "refund"])
    .optional(),
  scope: z.enum(["all", "regular", "event"]).default("all"),
});

function result(change: Change, value: object): Change {
  return typeof change === "string" ? change : { ...change, result: value };
}
function scopeItem<T extends { id: string; eventId: string }>(
  rows: T[],
  event: string,
  id: string,
) {
  return findOwned(
    rows.filter((row) => row.eventId === event),
    id,
  );
}
function noDuplicate<T extends { id: string }>(rows: readonly T[], id: string) {
  if (rows.some((row) => row.id === id))
    throw conflict("That record ID already exists.");
}
function plan<K extends keyof Dataset["planning"]>(
  data: Dataset,
  key: K,
  value: Dataset["planning"][K],
  message: string,
  body?: object,
): Change {
  return {
    data: { ...data, planning: { ...data.planning, [key]: value } },
    message,
    result: body,
  };
}
function posting(data: Dataset, fields: object) {
  const row = makeTransaction(fields);
  noDuplicate(data.transactions, row.id);
  return coreCommand(
    data,
    { kind: "save-transaction", row },
    { id: row.id, transaction: row },
  );
}
function buildReport(data: Dataset, q: z.infer<typeof reportQuery>) {
  const month = q.month ?? todayInIndia().slice(0, 7);
  const period =
    q.period ??
    (q.from || q.to ? "Custom" : data.planning.preferences.reportPeriod);
  const range =
    period === "Custom" && q.from && q.to
      ? { from: q.from, to: q.to }
      : periodRange(period, month, data.planning.preferences.yearStart);
  if (
    (period === "Custom" && (!q.from || !q.to)) ||
    range.from > range.to ||
    (Date.parse(range.to) - Date.parse(range.from)) / 86400000 > 366
  )
    throw invalid("Choose an ordered range of up to 367 days.");
  const filters: Filters = {
    account: q.account ?? "",
    category: q.category ?? "",
    subcategory: q.subcategory ?? "",
    event: q.event ?? "",
    type: q.transactionType ?? "",
    scope: q.scope,
  };
  const entries = reportTransactions(data, range, filters);
  return {
    range,
    filters,
    type: q.type,
    report: makeReport(q.type, data, range, filters, todayInIndia()),
    insights: reportInsights(data, entries, range),
  };
}

export function advancedApi(
  db: PrismaClient,
  guards: Guards,
  docs: ApiDocs,
  logger: Logger,
  development: boolean,
  draftSecret: string,
) {
  const router = Router();
  const { read, write, view } = financeRoutes(router, db, guards, docs);
  read(
    "/events",
    "List events and spending",
    view((data) =>
      data.events.map((event) => ({
        event,
        financials: eventFinancials(data, event.id),
      })),
    ),
  );
  read(
    "/events/:id",
    "Read event details and related budget and participant records",
    view((data, req) => {
      const event = findOwned(data.events, pathId(req)),
        id = event.id;
      const month = input(date, req.query).month;
      return {
        event,
        financials: eventFinancials(
          data,
          id,
          month ? monthRange(month) : undefined,
        ),
        allocations: data.allocations.filter((row) => row.eventId === id),
        vendors: data.vendors.filter((row) => row.eventId === id),
        contributions: data.contributions.filter((row) => row.eventId === id),
      };
    }),
    ["month"],
  );
  write(
    "post",
    "/events",
    "Create an event",
    eventBody,
    (data, { allowOverrun, ...body }) => {
      const event = { ...body, id: body.id ?? randomUUID() };
      noDuplicate(data.events, event.id);
      return coreCommand(
        data,
        { kind: "save-event", event, allowOverrun },
        { id: event.id },
      );
    },
    201,
  );
  write(
    "patch",
    "/events/:id",
    "Edit or archive an event",
    eventBody.omit({ id: true }).partial(),
    (data, { allowOverrun, ...body }, req) => {
      const event = { ...findOwned(data.events, pathId(req)), ...body };
      return coreCommand(
        data,
        { kind: "save-event", event, allowOverrun },
        { id: event.id },
      );
    },
  );
  write(
    "post",
    "/events/:id/allocations",
    "Add an event budget allocation",
    eventAllocationBody,
    (data, { allowOverrun, ...body }, req) => {
      const event = findOwned(data.events, pathId(req));
      const allocation = {
        ...body,
        id: body.id ?? randomUUID(),
        eventId: event.id,
      };
      noDuplicate(data.allocations, allocation.id);
      return coreCommand(
        data,
        { kind: "save-allocation", allocation, allowOverrun },
        { id: allocation.id },
      );
    },
    201,
  );
  write(
    "patch",
    "/events/:id/allocations/:allocationId",
    "Update or archive an event allocation",
    eventAllocationBody.omit({ id: true }).partial(),
    (data, { allowOverrun, ...body }, req) => {
      const allocation = {
        ...scopeItem(
          data.allocations,
          pathId(req),
          pathId(req, "allocationId"),
        ),
        ...body,
      };
      return coreCommand(
        data,
        { kind: "save-allocation", allocation, allowOverrun },
        { id: allocation.id },
      );
    },
  );
  write(
    "post",
    "/events/:id/expenses",
    "Post an event expense",
    movement,
    (data, body, req) => {
      const event = findOwned(data.events, pathId(req));
      return posting(data, { ...body, type: "expense", eventId: event.id });
    },
    201,
  );
  write(
    "patch",
    "/events/:id/transactions/:transactionId",
    "Assign an expense to an event or detach it",
    z.strictObject({
      detach: z.boolean().optional(),
      confirmLinks: z.boolean().optional(),
    }),
    (data, body, req) => {
      const event = findOwned(data.events, pathId(req)),
        transaction = findOwned(
          data.transactions,
          pathId(req, "transactionId"),
        );
      if (
        body.detach &&
        (transaction.type !== "expense" || transaction.eventId !== event.id)
      )
        throw missing();
      return coreCommand(
        data,
        {
          kind: "assign-event",
          transactionId: transaction.id,
          eventId: body.detach ? undefined : event.id,
          detachLinks: body.confirmLinks,
          updatedAt: new Date().toISOString(),
        },
        { id: transaction.id },
      );
    },
  );
  read(
    "/events/:id/vendors",
    "List vendor commitments and payments",
    view((data, req) => {
      const event = findOwned(data.events, pathId(req));
      const info = eventFinancials(data, event.id);
      const index = new Map(data.transactions.map((row) => [row.id, row]));
      return data.vendors
        .filter((row) => row.eventId === event.id)
        .map((vendor) => ({
          vendor,
          financials: vendorFinancials(vendor, info.rows, index),
        }));
    }),
  );
  write(
    "post",
    "/events/:id/vendors",
    "Record a vendor commitment",
    vendorBody,
    (data, body, req) => {
      const event = findOwned(data.events, pathId(req)),
        vendor = { ...body, id: body.id ?? randomUUID(), eventId: event.id };
      noDuplicate(data.vendors, vendor.id);
      return coreCommand(
        data,
        { kind: "save-vendor", vendor },
        { id: vendor.id },
      );
    },
    201,
  );
  write(
    "patch",
    "/events/:id/vendors/:vendorId",
    "Edit or cancel a vendor commitment",
    vendorBody.omit({ id: true }).partial(),
    (data, body, req) => {
      const vendor = {
        ...scopeItem(data.vendors, pathId(req), pathId(req, "vendorId")),
        ...body,
      };
      return coreCommand(
        data,
        { kind: "save-vendor", vendor },
        { id: vendor.id },
      );
    },
  );
  write(
    "post",
    "/events/:id/vendors/:vendorId/payments",
    "Post a vendor payment",
    movement,
    (data, body, req) => {
      const vendor = scopeItem(
        data.vendors,
        pathId(req),
        pathId(req, "vendorId"),
      );
      return posting(data, {
        ...body,
        merchant: body.merchant ?? vendor.name,
        type: "expense",
        eventId: vendor.eventId,
        vendorId: vendor.id,
        categoryId: vendor.categoryId,
      });
    },
    201,
  );
  write(
    "post",
    "/events/:id/vendors/:vendorId/refunds",
    "Post a refund against a vendor payment",
    movement,
    (data, body, req) => {
      const vendor = scopeItem(
        data.vendors,
        pathId(req),
        pathId(req, "vendorId"),
      );
      const original = findOwned(
        data.transactions,
        body.originalTransactionId ?? "",
      );
      if (
        original.type !== "expense" ||
        original.vendorId !== vendor.id ||
        original.eventId !== vendor.eventId
      )
        throw missing();
      return posting(data, {
        ...body,
        merchant: body.merchant ?? vendor.name,
        type: "refund",
      });
    },
    201,
  );
  read(
    "/events/:id/contributions",
    "List contribution pledges and receipts",
    view((data, req) => {
      const event = findOwned(data.events, pathId(req)),
        rows = eventFinancials(data, event.id).rows;
      return data.contributions
        .filter((row) => row.eventId === event.id)
        .map((contribution) => ({
          contribution,
          financials: contributionFinancials(contribution, rows),
        }));
    }),
  );
  write(
    "post",
    "/events/:id/contributions",
    "Create a contribution pledge",
    contributionBody,
    (data, body, req) => {
      const event = findOwned(data.events, pathId(req)),
        contribution = {
          ...body,
          id: body.id ?? randomUUID(),
          eventId: event.id,
        };
      noDuplicate(data.contributions, contribution.id);
      return coreCommand(
        data,
        { kind: "save-contribution", contribution },
        { id: contribution.id },
      );
    },
    201,
  );
  write(
    "patch",
    "/events/:id/contributions/:contributionId",
    "Edit or cancel a contribution",
    contributionBody.omit({ id: true }).partial(),
    (data, body, req) => {
      const contribution = {
        ...scopeItem(
          data.contributions,
          pathId(req),
          pathId(req, "contributionId"),
        ),
        ...body,
      };
      return coreCommand(
        data,
        { kind: "save-contribution", contribution },
        { id: contribution.id },
      );
    },
  );
  write(
    "post",
    "/events/:id/contributions/:contributionId/receipts",
    "Record received contribution",
    movement,
    (data, body, req) => {
      const contribution = scopeItem(
        data.contributions,
        pathId(req),
        pathId(req, "contributionId"),
      );
      return posting(data, {
        ...body,
        merchant: body.merchant ?? contribution.name,
        type: "income",
        eventId: contribution.eventId,
        contributionId: contribution.id,
        categoryId: CONTRIBUTION_CATEGORY,
        subcategoryId: null,
      });
    },
    201,
  );

  router.use(importApi(db, guards, docs, logger, development, draftSecret));

  read(
    "/budgets",
    "Read monthly budget and actual category spending",
    view((data, req) =>
      budgetOverview(
        data,
        input(date, req.query).month ?? todayInIndia().slice(0, 7),
      ),
    ),
    ["month"],
  );
  read(
    "/budgets/history",
    "Read budget history",
    view((data) =>
      data.planning.budgets.map((budget) => budgetOverview(data, budget.month)),
    ),
  );
  write(
    "post",
    "/budgets",
    "Set a monthly budget",
    monthlyBudgetSchema,
    (data, budget) =>
      plan(
        data,
        "budgets",
        [
          ...data.planning.budgets.filter((row) => row.month !== budget.month),
          budget,
        ],
        "Monthly budget saved.",
        { month: budget.month },
      ),
  );
  write(
    "delete",
    "/budgets/:month",
    "Remove an unused monthly budget",
    undefined,
    (data, _body, req) => {
      const month = input(monthSchema, req.params.month),
        current = budgetOverview(data, month);
      if (!current.budget) throw missing();
      if (current.transactions.length)
        throw invalid("Only an unused monthly budget can be removed.");
      return {
        data: {
          ...data,
          planning: {
            ...data.planning,
            budgets: data.planning.budgets.filter((row) => row.month !== month),
            categoryBudgets: data.planning.categoryBudgets.filter(
              (row) => row.month !== month,
            ),
          },
        },
        message: "Monthly budget removed.",
      };
    },
  );
  write(
    "post",
    "/budgets/:month/allocations",
    "Add a category or subcategory budget",
    categoryBudgetSchema.omit({ id: true, month: true }).extend(optionalId),
    (data, body, req) => {
      const month = input(monthSchema, req.params.month),
        row = { ...body, id: body.id ?? randomUUID(), month };
      noDuplicate(data.planning.categoryBudgets, row.id);
      return plan(
        data,
        "categoryBudgets",
        [...data.planning.categoryBudgets, row],
        "Category limit saved.",
        { id: row.id },
      );
    },
    201,
  );
  write(
    "patch",
    "/budgets/:month/allocations/:id",
    "Update a category budget allocation",
    categoryBudgetSchema.omit({ id: true, month: true }).partial(),
    (data, body, req) => {
      const month = input(monthSchema, req.params.month);
      const current = findOwned(
          data.planning.categoryBudgets.filter((row) => row.month === month),
          pathId(req),
        ),
        row = { ...current, ...body };
      return plan(
        data,
        "categoryBudgets",
        upsert(data.planning.categoryBudgets, row),
        "Category limit saved.",
        { id: row.id },
      );
    },
  );
  write(
    "delete",
    "/budgets/:month/allocations/:id",
    "Remove a category budget allocation",
    undefined,
    (data, _body, req) => {
      const month = input(monthSchema, req.params.month);
      const row = findOwned(
        data.planning.categoryBudgets.filter((row) => row.month === month),
        pathId(req),
      );
      return plan(
        data,
        "categoryBudgets",
        data.planning.categoryBudgets.filter((item) => item.id !== row.id),
        "Category limit removed.",
      );
    },
  );
  write(
    "post",
    "/budgets/:month/copy",
    "Copy a previous monthly plan and category caps",
    z.strictObject({ allocationsOnly: z.boolean().default(false) }),
    (data, body, req) => {
      const month = input(monthSchema, req.params.month);
      const previousDate = new Date(month + "-01T00:00:00Z");
      previousDate.setUTCMonth(previousDate.getUTCMonth() - 1);
      const previous = previousDate.toISOString().slice(0, 7);
      const budget = data.planning.budgets.find(
        (row) => row.month === previous,
      );
      if (!budget) throw missing();
      const current = data.planning.budgets.find((row) => row.month === month);
      if (body.allocationsOnly && !current)
        throw invalid("Set a monthly budget first.");
      return {
        data: {
          ...data,
          planning: {
            ...data.planning,
            budgets: body.allocationsOnly
              ? data.planning.budgets
              : [
                  ...data.planning.budgets.filter((row) => row.month !== month),
                  { ...budget, month },
                ],
            categoryBudgets: [
              ...data.planning.categoryBudgets.filter(
                (row) => row.month !== month,
              ),
              ...data.planning.categoryBudgets
                .filter((row) => row.month === previous)
                .map((row) => ({ ...row, id: randomUUID(), month })),
            ],
          },
        },
        message: "Previous allocation plan copied.",
      };
    },
  );

  read(
    "/recurring",
    "List recurring items and monthly occurrences",
    view((data, req) => {
      const month = input(date, req.query).month ?? todayInIndia().slice(0, 7);
      return {
        items: data.planning.recurring,
        occurrences: listOccurrences(data, monthRange(month), todayInIndia()),
      };
    }),
    ["month"],
  );
  write(
    "post",
    "/recurring",
    "Create a recurring schedule",
    recurringBody,
    (data, body) => {
      const item = { ...body, id: body.id ?? randomUUID() };
      noDuplicate(data.planning.recurring, item.id);
      return result(saveRecurring(data, item, todayInIndia()), { id: item.id });
    },
    201,
  );
  write(
    "patch",
    "/recurring/:id",
    "Edit, pause, or resume a recurring schedule",
    recurringBody.omit({ id: true }).partial(),
    (data, body, req) => {
      const item = {
        ...findOwned(data.planning.recurring, pathId(req)),
        ...body,
      };
      return result(saveRecurring(data, item, todayInIndia()), { id: item.id });
    },
  );
  write(
    "post",
    "/recurring/:id/occurrences/:scheduled",
    "Record, match, skip or reschedule a recurring occurrence",
    occurrenceBody,
    (data, body, req) => {
      const item = findOwned(data.planning.recurring, pathId(req)),
        scheduled = input(dateSchema, req.params.scheduled),
        id = occurrenceKey(item.id, scheduled);
      const occurrence = data.planning.occurrences.find(
        (row) => row.id === id,
      ) ?? { id, itemId: item.id, scheduled, due: scheduled, skipped: false };
      if (body.action === "record") {
        const transaction = makeTransaction({
          ...body.payment,
          type: "expense",
          eventId: null,
          merchant: body.payment.merchant ?? item.merchant,
          categoryId: body.payment.categoryId ?? item.categoryId,
          subcategoryId: body.payment.subcategoryId ?? item.subcategoryId,
        });
        return result(
          updateOccurrence(data, occurrence, { type: "record", transaction }),
          { id, transactionId: transaction.id },
        );
      }
      if (body.action === "reschedule")
        return result(
          updateOccurrence(data, occurrence, {
            type: "reschedule",
            due: body.due,
          }),
          { id },
        );
      if (body.action === "link")
        return result(
          updateOccurrence(data, occurrence, {
            type: "link",
            transactionId: body.transactionId,
          }),
          { id },
        );
      return result(updateOccurrence(data, occurrence, { type: body.action }), {
        id,
      });
    },
  );
  read(
    "/savings",
    "List savings goals, reserved amounts, and available account balances",
    view((data) => ({
      types: goalTypes,
      goals: data.planning.goals.map((goal) => ({
        goal,
        reserved: reservedSavings(data, { goalId: goal.id }),
      })),
      accounts: data.accounts
        .filter(
          (account) =>
            !account.archived &&
            account.type !== "credit" &&
            account.type !== "loan",
        )
        .map((account) => ({
          id: account.id,
          available: availableSavings(data, account.id),
        })),
    })),
  );
  read(
    "/savings/:id/allocations",
    "List a goal's allocation and release history",
    view((data, req) => {
      const goal = findOwned(data.planning.goals, pathId(req));
      return {
        goal,
        items: data.planning.savings.filter((row) => row.goalId === goal.id),
        reserved: reservedSavings(data, { goalId: goal.id }),
      };
    }),
  );
  write(
    "post",
    "/savings",
    "Create a savings goal",
    goalBody.extend({ initial: moneySchema.min(1).optional() }),
    (data, { initial, ...body }) => {
      const goal = { ...body, id: body.id ?? randomUUID() };
      noDuplicate(data.planning.goals, goal.id);
      if (initial) {
        if (!goal.linkedAccountId)
          return "Choose a linked account for the initial allocation.";
        return result(
          allocateSavings(
            {
              ...data,
              planning: {
                ...data.planning,
                goals: [...data.planning.goals, goal],
              },
            },
            {
              id: randomUUID(),
              goalId: goal.id,
              accountId: goal.linkedAccountId,
              amount: initial,
              date: goal.start,
              kind: "reserve",
              notes: "Initial allocation",
            },
          ),
          { id: goal.id },
        );
      }
      return plan(
        data,
        "goals",
        [...data.planning.goals, goal],
        "Savings goal created.",
        { id: goal.id },
      );
    },
    201,
  );
  write(
    "patch",
    "/savings/:id",
    "Edit or archive a savings goal",
    goalBody.omit({ id: true }).partial(),
    (data, body, req) => {
      const goal = { ...findOwned(data.planning.goals, pathId(req)), ...body };
      return plan(
        data,
        "goals",
        upsert(data.planning.goals, goal),
        "Savings goal updated.",
        { id: goal.id },
      );
    },
  );
  write(
    "post",
    "/savings/:id/allocations",
    "Reserve, release, or transfer funds for a savings goal",
    reservationBody,
    (data, { counterpartId, ...body }, req) => {
      const goal = findOwned(data.planning.goals, pathId(req)),
        row = { ...body, goalId: goal.id, id: body.id ?? randomUUID() };
      noDuplicate(data.planning.savings, row.id);
      if (counterpartId && row.transferId)
        throw invalid(
          "Provide either an existing transfer or a new counterpart account.",
        );
      return result(allocateSavings(data, row, counterpartId), { id: row.id });
    },
    201,
  );
  read(
    "/loans",
    "List loans and their outstanding principal",
    view((data) =>
      data.planning.loans.map((loan) => ({
        loan,
        outstanding: loanOutstanding(data, loan),
      })),
    ),
  );
  read(
    "/loans/:id",
    "Read loan terms, amortization, and booked payments",
    view((data, req) => {
      const loan = findOwned(data.planning.loans, pathId(req)),
        outstanding = loanOutstanding(data, loan);
      const liability = findOwned(data.accounts, loan.liabilityId);
      return {
        loan,
        liability,
        outstanding,
        payments: data.planning.loanPayments.filter(
          (row) => row.loanId === loan.id,
        ),
        schedule: amortization(
          outstanding,
          loan.annualBps,
          loan.emi,
          loan.months,
          loan.firstDue,
        ),
      };
    }),
  );
  write(
    "post",
    "/loans",
    "Create a loan and its dedicated liability account",
    loanBody,
    (data, { openingBalance, openingDate, ...body }) => {
      const loan = {
        ...body,
        id: body.id ?? randomUUID(),
        liabilityId: randomUUID(),
      };
      noDuplicate(data.planning.loans, loan.id);
      return result(saveLoan(data, loan, openingBalance, openingDate), {
        id: loan.id,
        liabilityId: loan.liabilityId,
      });
    },
    201,
  );
  write(
    "patch",
    "/loans/:id",
    "Edit loan terms without changing opening principal",
    loanBody
      .omit({ id: true, openingBalance: true, openingDate: true })
      .partial(),
    (data, body, req) => {
      const loan = { ...findOwned(data.planning.loans, pathId(req)), ...body };
      const liability = findOwned(data.accounts, loan.liabilityId);
      return result(
        saveLoan(data, loan, liability.openingBalance, liability.openingDate),
        { id: loan.id },
      );
    },
  );
  write(
    "post",
    "/loans/:id/payments",
    "Post disbursement, EMI, prepayment, or fee",
    loanPayment,
    (data, body, req) => {
      const loan = findOwned(data.planning.loans, pathId(req));
      const changed = recordLoanPayment(data, { ...body, loanId: loan.id });
      if (typeof changed === "string") return changed;
      const previous = new Set(data.planning.loanPayments.map((row) => row.id));
      const posted = changed.data.planning.loanPayments.find(
        (row) => !previous.has(row.id),
      );
      return result(changed, { id: posted?.id, payment: posted });
    },
    201,
  );
  write(
    "patch",
    "/loans/:id/payments/:paymentId",
    "Replace a loan payment split",
    loanPayment,
    (data, body, req) => {
      const loan = findOwned(data.planning.loans, pathId(req)),
        current = findOwned(
          data.planning.loanPayments.filter((row) => row.loanId === loan.id),
          pathId(req, "paymentId"),
        );
      return result(
        recordLoanPayment(data, {
          ...body,
          loanId: loan.id,
          current: current.id,
        }),
        { id: current.id },
      );
    },
  );
  write(
    "post",
    "/loans/:id/payments/:paymentId/reverse",
    "Reverse a loan payment atomically",
    undefined,
    (data, _body, req) => {
      const loan = findOwned(data.planning.loans, pathId(req)),
        payment = findOwned(
          data.planning.loanPayments.filter((row) => row.loanId === loan.id),
          pathId(req, "paymentId"),
        );
      return result(reverseLoanPayment(data, payment), { id: payment.id });
    },
  );

  read(
    "/reports",
    "Generate a filtered financial report and deterministic insights",
    view((data, req) => buildReport(data, input(reportQuery, req.query))),
    Object.keys(reportQuery.shape),
  );
  router.get("/reports/export", guards.requireAuth, async (req, res) => {
    const query = input(reportQuery, req.query);
    const { data } = await readView(db, res, async (tx, workspace) =>
      buildReport((await snapshot(tx, workspace)).data, query),
    );
    const body = csvText([
      [
        "Label",
        "Date",
        ...data.report.columns.map((column) => column + " (INR)"),
      ],
      ...data.report.rows.map((row) => [
        row.label,
        row.date ?? "",
        ...row.values.map((value) => value / 100),
      ]),
    ]);
    res
      .set(
        "Content-Disposition",
        'attachment; filename="md-fintrack-report.csv"',
      )
      .type("text/csv")
      .send(body);
  });
  docs.add(
    "/reports/export",
    "get",
    "Download a filtered financial report as CSV",
    {
      private: true,
      query: Object.keys(reportQuery.shape),
      contentType: "text/csv",
    },
  );
  read(
    "/settings",
    "Read personal appearance and workspace financial preferences",
    async (_req, tx, workspace) => {
      const member = await tx.workspaceMember.findUniqueOrThrow({
        where: { workspace_id: workspace },
      });
      const preferences = await tx.userPreference.findUnique({
        where: { user_id: member.user_id },
        select: { theme: true, sidebar: true },
      });
      const [stored] = await rows(tx, workspace, workspacePrefs);
      const current = workspacePreferences(stored);
      return {
        appearance: preferences,
        financial: current.financial,
        month: current.month ?? null,
      };
    },
  );
  write(
    "patch",
    "/settings",
    "Update user and workspace preferences",
    reserve,
    (data, body) => {
      const current = data.planning.preferences,
        field = body.financial;
      const preferences = field
        ? {
            ...current,
            ...field,
            defaultAccount:
              field.defaultAccount === null
                ? undefined
                : (field.defaultAccount ?? current.defaultAccount),
          }
        : current;
      return {
        data: { ...data, planning: { ...data.planning, preferences } },
        message: "Preferences saved.",
        selectedMonth: body.month,
        appearance: body.appearance,
      };
    },
  );
  return router;
}
