import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  withWorkspaceWrite,
  assertWorkspaceMoney,
} from "../repositories/workspaces.js";
import { principal } from "../auth/router.js";
import {
  ApiError,
  conflict,
  input,
  invalid,
  missing,
  requestId,
} from "../http/errors.js";
import {
  datasetSchema,
  datasetIssue,
  defaultFinancialPreferences,
  financialPreferencesSchema,
  type Dataset,
} from "./domain.js";
import { coreRows, workspaceRevision, type Row, type Tx } from "./rows.js";
import { advancedRows, persistDataset } from "./advanced-rows.js";

const revisionHeader = z
  .string()
  .regex(/^("?)(?:0|[1-9]\d{0,15})\1$/)
  .transform((value) => Number(value.replaceAll('"', "")))
  .refine(Number.isSafeInteger);
const keyHeader = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);
export const idField = z
  .string()
  .min(1)
  .max(160)
  .refine(
    (value) =>
      Boolean(value.trim()) &&
      value !== "." &&
      value !== ".." &&
      !/[/\\?#]/.test(value) &&
      ![...value].some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
      ),
  );
export type Change =
  | {
      data: Dataset;
      message: string;
      result?: object;
      selectedMonth?: string | null;
      replace?: boolean;
      receiptSources?: Row[];
      unchanged?: boolean;
      appearance?: {
        theme?: "system" | "light" | "dark";
        sidebar?: "expanded" | "collapsed";
      };
    }
  | string;

export function workspacePreferences(preferences?: Row) {
  return {
    financial: preferences
      ? financialPreferencesSchema.parse({
          ...preferences,
          reminders: {
            budgets: preferences.budgets,
            recurring: preferences.recurring,
            overdue: preferences.overdue,
            emi: preferences.emi,
            goals: preferences.goals,
          },
        })
      : defaultFinancialPreferences,
    month:
      typeof preferences?.month === "string" ? preferences.month : undefined,
  };
}

export async function snapshot(
  tx: Tx,
  workspace: string,
  includeLedger = true,
) {
  await assertWorkspaceMoney(tx, workspace);
  const { accounts, categories, transactions, preferences } = await coreRows(
    tx,
    workspace,
    includeLedger,
  );
  const { receipts, planning, ...advanced } = await advancedRows(
    tx,
    workspace,
    transactions!,
    includeLedger,
  );
  const { financial, month } = workspacePreferences(preferences);
  const data = datasetSchema.parse({
    accounts,
    categories,
    ...advanced,
    planning: {
      ...planning,
      preferences: financial,
    },
  });
  return {
    data,
    receipts,
    month,
  };
}

export async function latestRevision(tx: Tx, workspace: string) {
  const row = await tx.workspace.findUnique({
    where: { id: workspace },
    select: { revision: true },
  });
  if (!row) throw missing();
  return workspaceRevision(row.revision);
}

export function readView<T>(
  db: PrismaClient,
  res: Response,
  operation: (tx: Tx, workspace: string) => Promise<T>,
) {
  const actor = principal(res);
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '12s'`;
      const revision = await latestRevision(tx, actor.workspaceId);
      const value = await operation(tx, actor.workspaceId);
      verifyOutput(value);
      res.set("ETag", '"' + revision + '"');
      return { revision, data: value };
    },
    { isolationLevel: "RepeatableRead", timeout: 15000 },
  );
}

function verifyOutput(value: unknown): void {
  if (
    typeof value === "bigint" ||
    (typeof value === "number" &&
      (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER))
  )
    throw invalid("This financial result exceeds the supported numeric range.");
  if (value && typeof value === "object")
    for (const child of Object.values(value)) verifyOutput(child);
}

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, ordered(child)]),
    );
  return value;
}
export function financialFingerprint(value: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(ordered(value)))
    .digest();
}
type ChangeContext = { tx: Tx; workspace: string; sessionId: string };

async function replaceDataset(
  tx: Tx,
  workspace: string,
  before: Awaited<ReturnType<typeof snapshot>>,
  next: Dataset,
  selectedMonth?: string | null,
  receiptSources?: Row[],
) {
  // Detach the default account before removing any account rows.
  await tx.workspacePreference.updateMany({
    where: { workspace_id: workspace },
    data: { default_account_id: null },
  });
  const preferences = {
    ...before.data.planning.preferences,
    defaultAccount: undefined,
  };
  const cleared: Dataset = {
    accounts: [],
    categories: [],
    transactions: [],
    events: [],
    allocations: [],
    vendors: [],
    contributions: [],
    merchantRules: [],
    importBatches: [],
    planning: {
      budgets: [],
      categoryBudgets: [],
      recurring: [],
      occurrences: [],
      goals: [],
      savings: [],
      loans: [],
      loanPayments: [],
      preferences,
    },
  };
  await persistDataset(tx, workspace, before, cleared);
  await persistDataset(
    tx,
    workspace,
    { data: cleared, receipts: [], month: before.month },
    next,
    selectedMonth,
    receiptSources,
  );
}

export async function mutate(
  db: PrismaClient,
  req: Request,
  res: Response,
  operation: string,
  payload: unknown,
  change: (data: Dataset, context: ChangeContext) => Change | Promise<Change>,
  status = 200,
) {
  const key = input(keyHeader, req.get("Idempotency-Key"));
  if (!req.get("If-Match"))
    throw new ApiError(
      428,
      "REVISION_REQUIRED",
      "Provide the workspace revision in If-Match.",
    );
  const expected = input(revisionHeader, req.get("If-Match"));
  const fingerprint = financialFingerprint([req.params, payload]);
  const actor = principal(res);
  const workspace = actor.workspaceId;
  const output = await withWorkspaceWrite(
    db,
    workspace,
    async (tx) => {
      const previous = await tx.idempotencyRecord.findUnique({
        where: {
          workspace_id_operation_key: {
            workspace_id: workspace,
            operation,
            key,
          },
        },
      });
      if (previous) {
        if (!Buffer.from(previous.fingerprint).equals(fingerprint))
          throw conflict(
            "This idempotency key was used with a different request.",
          );
        return {
          status: previous.status,
          result: previous.result,
          replayed: true,
        };
      }
      const revision = await latestRevision(tx, workspace);
      if (revision !== expected)
        throw new ApiError(
          412,
          "STALE_REVISION",
          "Refresh the workspace before editing.",
        );
      const previousState = await snapshot(tx, workspace);
      const { data } = previousState;
      const outcome = await change(data, {
        tx,
        workspace,
        sessionId: actor.sessionId,
      });
      if (typeof outcome === "string") throw invalid(outcome);
      const next = input(datasetSchema, outcome.data),
        issue = datasetIssue(next);
      if (issue) throw invalid(issue);
      if (outcome.replace)
        await replaceDataset(
          tx,
          workspace,
          previousState,
          next,
          outcome.selectedMonth,
          outcome.receiptSources,
        );
      else if (!outcome.unchanged)
        await persistDataset(
          tx,
          workspace,
          previousState,
          next,
          outcome.selectedMonth,
        );
      if (outcome.appearance) {
        await tx.userPreference.upsert({
          where: { user_id: actor.id },
          create: { user_id: actor.id, ...outcome.appearance },
          update: outcome.appearance,
        });
      }
      const result = {
        revision: revision + Number(!outcome.unchanged),
        message: outcome.message,
        ...outcome.result,
      };
      verifyOutput(result);
      // Cache only the bounded JSON mutation receipt, with the same workspace commit.
      const json = JSON.parse(JSON.stringify(result));
      await tx.idempotencyRecord.create({
        data: {
          workspace_id: workspace,
          operation,
          key,
          fingerprint,
          status,
          result: json,
        },
      });
      await tx.auditLog.create({
        data: {
          actor_id: actor.id,
          workspace_id: workspace,
          request_id: requestId(res),
          action: operation,
          entity_id: typeof json.id === "string" ? json.id : undefined,
        },
      });
      return {
        status,
        result: json,
        replayed: false,
        unchanged: Boolean(outcome.unchanged),
      };
    },
    (result) => result.replayed || result.unchanged === true,
  );
  if (output.replayed) res.set("Idempotency-Replayed", "true");
  res.status(output.status).json(output.result);
}
