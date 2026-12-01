import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import { invalid, input } from "../http/errors.js";
import type { ApiDocs } from "../http/openapi.js";
import {
  coreCommand,
  financeRoutes,
  findOwned,
  pathId,
  type Guards,
} from "./core.js";
import { idField, readView, snapshot } from "./service.js";
import {
  dateSchema,
  monthSchema,
  merchantRuleSchema,
  moneySchema,
  statementTypes,
  transactionTypes,
  type Dataset,
} from "./domain.js";
import { makeFixture } from "../../../frontend/src/features/statement-import/statement-fixtures.js";
import {
  allowedStatementTypes,
  duplicateStatus,
  makeReview,
  specIssue,
  type ReviewRow,
} from "../../../frontend/src/features/statement-import/import-review.js";
import {
  prepareImport,
  prepareUndo,
  undoInspection,
} from "../../../frontend/src/features/statement-import/import-commands.js";

const spec = z.strictObject({
  accountId: idField,
  institution: z.string().trim().min(1).max(80),
  period: monthSchema,
  type: z.enum(statementTypes),
  fixture: z.enum(["everyday", "mixed", "empty", "failure"]),
});
const selection = z.strictObject({
  rowId: idField,
  selected: z.boolean(),
  keepSeparate: z.boolean().optional(),
  date: dateSchema.optional(),
  merchant: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(500).optional(),
  amount: moneySchema.min(1).optional(),
  type: z.enum(transactionTypes).optional(),
  categoryId: idField.optional(),
  subcategoryId: z.union([idField, z.literal("")]).optional(),
  counterpartId: idField.optional(),
  originalId: idField.optional(),
  eventId: z.union([idField, z.literal("")]).optional(),
});
const confirm = z.strictObject({
  spec,
  rows: z.array(selection).max(25).optional(),
});
const ruleBody = merchantRuleSchema
  .omit({ id: true })
  .extend({ id: idField.optional() });
function extract(data: Dataset, body: z.infer<typeof spec>) {
  const issue = specIssue(body, data);
  if (issue) throw invalid(issue);
  const demo = makeFixture(body);
  return demo.state === "completed"
    ? { demo, review: makeReview(demo, body, data) }
    : { demo };
}

export function importApi(db: PrismaClient, guards: Guards, docs: ApiDocs) {
  const router = Router();
  const { read, view, write } = financeRoutes(router, db, guards, docs);
  read(
    "/imports",
    "List statement import history",
    view((data) => data.importBatches),
  );
  read(
    "/imports/:id",
    "Read batch history and safe undo preview",
    view((data, req) => {
      const batch = findOwned(data.importBatches, pathId(req));
      const inspect = undoInspection(data, batch.id);
      return {
        batch,
        undo: {
          issue: inspect.issue,
          summary: inspect.summary,
          accounts: inspect.accounts,
        },
      };
    }),
  );
  router.post(
    "/imports/review",
    guards.requireAuth,
    guards.csrfWrite,
    async (req, res) => {
      const setup = input(spec, req.body);
      const output = await readView(db, res, async (tx, workspace) => {
        const { data } = await snapshot(tx, workspace);
        const { demo, review } = extract(data, setup);
        if (!review)
          return {
            state: demo.state,
            message: "message" in demo ? demo.message : undefined,
          };
        const { context, rows } = review;
        return {
          state: demo.state,
          context,
          rows: rows.map((row) => ({
            ...row,
            duplicate: duplicateStatus(row, context, data, rows),
          })),
        };
      });
      res.json(output);
    },
  );
  docs.add(
    "/imports/review",
    "post",
    "Review a synthetic statement with workspace duplicate checks",
    { body: spec, private: true, csrf: true },
  );
  write(
    "post",
    "/imports/confirm",
    "Confirm selected synthetic rows atomically",
    confirm,
    (data, body) => {
      const { demo, review } = extract(data, body.spec);
      if (!review)
        return "message" in demo
          ? demo.message
          : "No statement rows are available.";
      const overrides = new Map(
        (body.rows ?? []).map((row) => [row.rowId, row]),
      );
      if (
        body.rows &&
        (overrides.size !== body.rows.length ||
          body.rows.some(
            (row) => !review.rows.some((item) => item.rowId === row.rowId),
          ))
      )
        throw invalid("Select distinct rows from the current review.");
      const rows = review.rows.map((row): ReviewRow => {
        const change = overrides.get(row.rowId);
        if (!change)
          return { ...row, selected: body.rows ? false : row.selected };
        if (change.type && !allowedStatementTypes(row).includes(change.type))
          throw invalid(
            "The selected type does not match the extracted statement movement.",
          );
        return {
          ...row,
          ...change,
          classStatus: change.type ? "Reviewed" : row.classStatus,
        };
      });
      const batchId = randomUUID();
      const saved = prepareImport(data, {
        context: review.context,
        rows,
        batchId,
        importedAt: new Date().toISOString(),
      });
      return typeof saved === "string"
        ? saved
        : {
            ...saved,
            result: {
              id: batchId,
              posted: saved.data.transactions.length - data.transactions.length,
            },
          };
    },
    201,
  );
  write(
    "post",
    "/imports/:id/undo",
    "Undo an eligible statement batch while retaining its history",
    undefined,
    (data, _body, req) => {
      const batch = findOwned(data.importBatches, pathId(req));
      const undone = prepareUndo(data, batch.id, new Date().toISOString());
      return typeof undone === "string"
        ? undone
        : { ...undone, result: { id: batch.id } };
    },
  );
  read(
    "/merchant-rules",
    "List workspace merchant categorization rules",
    view((data) => data.merchantRules),
  );
  write(
    "post",
    "/merchant-rules",
    "Create a merchant rule",
    ruleBody,
    (data, body) => {
      const rule = { ...body, id: body.id ?? randomUUID() };
      if (data.merchantRules.some((row) => row.id === rule.id))
        throw invalid("That rule ID already exists.");
      return coreCommand(data, { kind: "save-rule", rule }, { id: rule.id });
    },
    201,
  );
  write(
    "patch",
    "/merchant-rules/:id",
    "Update or deactivate a merchant rule",
    ruleBody.omit({ id: true }).partial(),
    (data, body, req) => {
      const rule = { ...findOwned(data.merchantRules, pathId(req)), ...body };
      return coreCommand(data, { kind: "save-rule", rule }, { id: rule.id });
    },
  );
  write(
    "delete",
    "/merchant-rules/:id",
    "Remove a merchant rule",
    undefined,
    (data, _body, req) => {
      const rule = findOwned(data.merchantRules, pathId(req));
      return coreCommand(
        data,
        { kind: "delete-rule", id: rule.id },
        { id: rule.id },
      );
    },
  );
  return router;
}
