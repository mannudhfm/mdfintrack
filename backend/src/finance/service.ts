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
  type Dataset,
} from "./domain.js";
import { coreRows, workspaceRevision, type Tx } from "./rows.js";
import { advancedRows, persistDataset } from "./advanced-rows.js";

const revisionHeader = z
  .string()
  .regex(/^"?(0|[1-9]\d{0,15})"?$/)
  .transform((value) => Number(value.replaceAll('"', "")))
  .refine(Number.isSafeInteger);
const keyHeader = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);
export const idField = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/);
export type Change =
  | {
      data: Dataset;
      message: string;
      result?: object;
      selectedMonth?: string | null;
      appearance?: {
        theme?: "system" | "light" | "dark";
        sidebar?: "expanded" | "collapsed";
      };
    }
  | string;

export async function snapshot(tx: Tx, workspace: string) {
  await assertWorkspaceMoney(tx, workspace);
  const { accounts, categories, transactions, preferences } = await coreRows(
    tx,
    workspace,
  );
  const { receipts, planning, ...advanced } = await advancedRows(
    tx,
    workspace,
    transactions!,
  );
  const data = datasetSchema.parse({
    accounts,
    categories,
    ...advanced,
    planning: {
      ...planning,
      preferences: preferences
        ? {
            ...preferences,
            reminders: {
              budgets: preferences.budgets,
              recurring: preferences.recurring,
              overdue: preferences.overdue,
              emi: preferences.emi,
              goals: preferences.goals,
            },
          }
        : defaultFinancialPreferences,
    },
  });
  return {
    data,
    receipts,
    month:
      typeof preferences?.month === "string" ? preferences.month : undefined,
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

export async function mutate(
  db: PrismaClient,
  req: Request,
  res: Response,
  operation: string,
  payload: unknown,
  change: (data: Dataset) => Change,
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
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(ordered([req.params, payload])))
    .digest();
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
      const outcome = change(data);
      if (typeof outcome === "string") throw invalid(outcome);
      const next = input(datasetSchema, outcome.data),
        issue = datasetIssue(next);
      if (issue) throw invalid(issue);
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
        revision: revision + 1,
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
      return { status, result: json, replayed: false };
    },
    (result) => result.replayed,
  );
  if (output.replayed) res.set("Idempotency-Replayed", "true");
  res.status(output.status).json(output.result);
}
