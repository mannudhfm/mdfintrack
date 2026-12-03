import { timingSafeEqual } from "node:crypto";
import express, { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import { starterCategories } from "../auth/router.js";
import { ApiError, conflict, input, invalid } from "../http/errors.js";
import type { ApiDocs } from "../http/openapi.js";
import {
  backupSchema,
  MAX_BACKUP_BYTES,
  parseBackup,
  receiptSourceSchema,
} from "../../../frontend/src/features/planning/backup.js";
import {
  budgetOverview,
  indexById,
  monthRange,
  summarizeLedger,
  withinRange,
  type Dataset,
} from "./domain.js";
import { financeRoutes, todayInIndia, type Guards } from "./core.js";
import { financialFingerprint, mutate, readView, snapshot } from "./service.js";

const mode = z.enum(["migrate", "restore"]);
const review = z.strictObject({ mode, backup: backupSchema });
const apply = z.strictObject({
  backup: backupSchema,
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
});
const ownership =
  /^(workspace_?id|owner_?id|user_?id|tenant_?id|source_workspace_id)$/i;
function containsOwnership(value: unknown, depth = 0): boolean {
  if (depth > 32) throw invalid("The backup contains unsupported nesting.");
  if (typeof value === "string" && value.includes("\0"))
    throw invalid("The backup contains unsupported characters.");
  if (Array.isArray(value))
    return value.some((child) => containsOwnership(child, depth + 1));
  return Boolean(
    value &&
    typeof value === "object" &&
    Object.entries(value).some(
      ([key, child]) =>
        ownership.test(key) || containsOwnership(child, depth + 1),
    ),
  );
}
function validated(value: unknown, fallback: string) {
  if (containsOwnership(value))
    throw invalid("The backup contains ownership fields.");
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_BACKUP_BYTES)
    throw new ApiError(
      413,
      "BACKUP_TOO_LARGE",
      "The JSON backup exceeds the 10 MiB application restore limit.",
    );
  // Bound nesting before parsing external data so very deep input fails cleanly.
  let backup;
  try {
    backup = parseBackup(value);
  } catch (error) {
    throw invalid(
      error instanceof Error
        ? error.message
        : "The backup could not be validated.",
    );
  }
  const month = backup.month ?? fallback;
  const sources = backup.receiptSources ?? [];
  const archived = new Map(
    backup.data.importBatches
      .filter((batch) => batch.undoneAt)
      .flatMap((batch) => batch.receipts.map((row) => [row.id, batch.id])),
  );
  if (
    new Set(sources.map((source) => source.id)).size !== sources.length ||
    sources.some((source) => archived.get(source.id) !== source.batchId)
  )
    throw invalid(
      "Archived statement sources must refer to unique receipts in the backup.",
    );
  const fingerprint = financialFingerprint({
    dataset: backup.data,
    month,
    sources,
  });
  return { backup, month, fingerprint };
}
function counts(data: Dataset) {
  const plan = data.planning;
  return {
    accounts: data.accounts.length,
    categories: data.categories.length,
    subcategories: data.categories.reduce(
      (count, category) => count + category.subcategories.length,
      0,
    ),
    transactions: data.transactions.length,
    events: data.events.length,
    eventAllocations: data.allocations.length,
    vendors: data.vendors.length,
    contributions: data.contributions.length,
    merchantRules: data.merchantRules.length,
    importBatches: data.importBatches.length,
    importRows: data.importBatches.reduce(
      (count, batch) => count + batch.receipts.length,
      0,
    ),
    budgets: plan.budgets.length,
    categoryBudgets: plan.categoryBudgets.length,
    recurringItems: plan.recurring.length,
    occurrences: plan.occurrences.length,
    savingsGoals: plan.goals.length,
    savingsAllocations: plan.savings.length,
    loans: plan.loans.length,
    loanPayments: plan.loanPayments.length,
  };
}
function describe(data: Dataset, month: string) {
  const entries = withinRange(data.transactions, monthRange(month));
  const budget = budgetOverview(data, month);
  return {
    counts: counts(data),
    totals: summarizeLedger(entries, indexById(data.transactions)),
    planned: budget.budget?.amount ?? 0,
    remaining: budget.remaining ?? 0,
  };
}
function eligible(data: Dataset) {
  const { categories, ...collections } = counts(data);
  void categories;
  return (
    Object.values(collections).every((count) => count === 0) &&
    data.categories.every(
      (category) =>
        !category.archived &&
        !category.description &&
        starterCategories.some(
          ([id, name, kind]) =>
            id === category.id &&
            name === category.name &&
            kind === category.type,
        ),
    )
  );
}

export function workspaceDataApi(
  db: PrismaClient,
  guards: Guards,
  docs: ApiDocs,
) {
  const router = Router();
  const root = "/workspace/data";
  router.use(
    root,
    guards.requireAuth,
    guards.csrfWrite,
    express.json({ limit: "11mb" }),
  );
  const { read } = financeRoutes(router, db, guards, docs);
  read(
    root + "/backup",
    "Export a versioned workspace backup",
    async (_req, tx, workspace) => {
      const current = await snapshot(tx, workspace);
      const receiptSources = current.receipts
        .filter(
          (row) =>
            row.transactionId === undefined &&
            current.data.importBatches.some(
              (batch) => batch.id === row.batchId && batch.undoneAt,
            ),
        )
        .map((row) =>
          receiptSourceSchema.parse({
            id: row.id,
            batchId: row.batchId,
            sourceRow: row.sourceRow,
            reference: row.reference,
            description: row.description,
            direction: row.direction,
            originalDate: row.originalDate,
          }),
        );
      return {
        format: "MD FinTrack backup",
        version: 3,
        appVersion: "0.1.0",
        exportedAt: new Date().toISOString(),
        receiptSources,
        month: current.month ?? todayInIndia().slice(0, 7),
        data: current.data,
      };
    },
  );
  router.post(root + "/preview", async (req, res) => {
    const proposed = input(review, req.body);
    const incoming = validated(proposed.backup, todayInIndia().slice(0, 7));
    const result = await readView(db, res, async (tx, workspace) => {
      const current = await snapshot(tx, workspace);
      const destination = await tx.workspace.findUniqueOrThrow({
        where: { id: workspace },
        select: { name: true },
      });
      const prior = await tx.migrationRecord.count({
        where: { workspace_id: workspace, fingerprint: incoming.fingerprint },
      });
      const allowed =
        proposed.mode === "restore" || prior > 0 || eligible(current.data);
      return {
        mode: proposed.mode,
        destination: destination.name,
        month: incoming.month,
        fingerprint: incoming.fingerprint.toString("hex"),
        eligible: allowed,
        previouslyMigrated: prior > 0,
        incoming: describe(incoming.backup.data, incoming.month),
        current: describe(current.data, incoming.month),
      };
    });
    res.json(result);
  });
  docs.add(
    root + "/preview",
    "post",
    "Validate backup and preview the workspace impact",
    { private: true, csrf: true, body: review },
  );

  for (const operation of mode.options) {
    router.post(root + "/" + operation, async (req, res) => {
      const body = input(apply, req.body);
      const incoming = validated(body.backup, todayInIndia().slice(0, 7));
      if (
        !timingSafeEqual(
          incoming.fingerprint,
          Buffer.from(body.fingerprint, "hex"),
        )
      )
        throw conflict(
          "This backup does not match the confirmed preview. Preview it again.",
        );
      await mutate(
        db,
        req,
        res,
        "workspace.data." + operation,
        { fingerprint: body.fingerprint },
        async (data, { tx, workspace, sessionId }) => {
          if (operation === "restore") {
            const now = new Date(),
              recent = new Date(+now - 5 * 60_000);
            const active = await tx.session.count({
              where: {
                id: sessionId,
                revoked_at: null,
                authenticated_at: { gte: recent },
                expires_at: { gt: now },
                idle_expires_at: { gt: now },
              },
            });
            if (!active)
              throw new ApiError(
                403,
                "RECENT_AUTH_REQUIRED",
                "Confirm your current password before replacing workspace data.",
              );
          } else {
            const known = await tx.migrationRecord.findUnique({
              where: {
                workspace_id_fingerprint: {
                  workspace_id: workspace,
                  fingerprint: incoming.fingerprint,
                },
              },
            });
            if (known)
              return {
                data,
                unchanged: true,
                message: "This browser dataset was already migrated.",
                result: { month: incoming.month, repeated: true },
              };
            if (!eligible(data))
              throw conflict(
                "Browser migration requires an empty workspace with only starter categories.",
              );
            await tx.migrationRecord.create({
              data: {
                workspace_id: workspace,
                fingerprint: incoming.fingerprint,
                source_version: incoming.backup.version,
                record_counts: counts(incoming.backup.data),
              },
            });
          }
          return {
            data: incoming.backup.data,
            replace: true,
            selectedMonth: incoming.month,
            receiptSources: incoming.backup.receiptSources,
            message:
              operation === "restore"
                ? "Workspace backup restored."
                : "Browser data migrated.",
            result: {
              month: incoming.month,
              counts: counts(incoming.backup.data),
            },
          };
        },
      );
    });
    docs.add(
      root + "/" + operation,
      "post",
      operation === "restore"
        ? "Replace workspace finance data after recent authentication"
        : "Migrate a validated browser dataset into an empty workspace",
      { private: true, csrf: true, idempotent: true, body: apply },
    );
  }
  return router;
}
