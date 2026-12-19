import { createHash, randomUUID } from "node:crypto";
import { raw, Router } from "express";
import type { Logger } from "pino";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import { ApiError, invalid, input, missing } from "../http/errors.js";
import { principal } from "../auth/router.js";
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
  STATEMENT_MAX_BYTES,
  STATEMENT_MAX_ROWS,
  type PdfLayout,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import { destinationMismatch } from "../../../frontend/src/features/statement-import/destination-account.js";
import { extractStatement } from "../statements/extract.js";
import {
  mappingSchema,
  normalizeTable,
  previewTables,
} from "../statements/normalize.js";
import { statementDrafts } from "../statements/drafts.js";
import { pdfJobs } from "../statements/pdf-jobs.js";
import { readPdfLimits } from "../statements/pdf-limits.js";
import { StatementError } from "../statements/table.js";
import {
  allowedStatementTypes,
  duplicateChecker,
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
function destinationIssue(
  data: Dataset,
  setup: z.infer<typeof spec>,
  pdf?: PdfLayout,
) {
  const issue = specIssue(setup, data);
  if (issue) throw invalid(issue);
  const account = findOwned(data.accounts, setup.accountId);
  return pdf ? destinationMismatch(pdf, account) : "";
}

const selection = z.strictObject({
  rowId: idField,
  selected: z.boolean(),
  keepSeparate: z.boolean().optional(),
  rememberMerchant: z.boolean().optional(),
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
const syntheticConfirm = z.strictObject({
  spec,
  rows: z.array(selection).max(25).optional(),
});
const confirm = z.union([
  syntheticConfirm,
  z.strictObject({
    previewId: z.uuid(),
    acknowledgeIssues: z.boolean(),
    rows: z.array(selection).min(1).max(STATEMENT_MAX_ROWS),
  }),
]);
const statementUpload = spec.omit({ fixture: true });
const upload = statementUpload.extend({ format: z.enum(["csv", "xlsx"]) });
const draftReviewBody = mappingSchema.extend({
  destinationAccountId: idField.optional(),
  acknowledgeAccountMismatch: z.boolean().optional(),
});
const passwordBody = z.strictObject({ password: z.string().min(1).max(256) });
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

export function importApi(
  db: PrismaClient,
  guards: Guards,
  docs: ApiDocs,
  logger: Logger,
  development: boolean,
) {
  const router = Router();
  const { read, view, write } = financeRoutes(router, db, guards, docs);
  const drafts = statementDrafts();
  const pdfLimits = readPdfLimits();
  const jobs = pdfJobs(drafts, pdfLimits, logger, development);
  async function setup(
    owner: { workspaceId: string },
    requested: z.infer<typeof statementUpload>,
  ) {
    const account = await db.account.findFirst({
      where: {
        workspace_id: owner.workspaceId,
        id: requested.accountId,
        archived: false,
      },
      select: { kind: true, institution: true },
    });
    if (!account) throw missing();
    if (
      requested.type === "credit"
        ? account.kind !== "credit"
        : !["bank", "savings"].includes(account.kind)
    )
      throw invalid("Choose a matching active bank or credit card account.");
    return {
      ...requested,
      institution: account.institution || requested.institution,
      fixture: "everyday",
    } as const;
  }
  let activeUploads = 0;
  let activePdfRequests = 0;
  router.post(
    "/imports/pdf",
    guards.requireAuth,
    guards.csrfWrite,
    (req, res, next) => {
      if (!req.is("application/octet-stream"))
        throw new ApiError(
          415,
          "STATEMENT_FORMAT",
          "Send a PDF statement as binary data.",
        );
      if (activePdfRequests >= 2)
        throw new ApiError(
          429,
          "STATEMENT_BUSY",
          "PDF extraction is busy. Try again shortly.",
        );
      activePdfRequests++;
      const timer = setTimeout(() => req.destroy(), 15_000).unref();
      res.once("close", () => {
        clearTimeout(timer);
        activePdfRequests--;
      });
      next();
    },
    raw({
      type: "application/octet-stream",
      limit: pdfLimits.uploadBytes,
      inflate: false,
    }),
    async (req, res) => {
      const owner = principal(res);
      const requested = input(statementUpload, req.query);
      const statement = await setup(owner, requested);
      if (!Buffer.isBuffer(req.body)) throw invalid("Choose a PDF statement.");
      res.status(202).json(jobs.start(owner, statement, req.body));
    },
  );
  router.get("/imports/pdf/:id", guards.requireAuth, (req, res) => {
    res.json(jobs.status(input(z.uuid(), req.params.id), principal(res)));
  });
  router.post(
    "/imports/pdf/:id/password",
    guards.requireAuth,
    guards.csrfWrite,
    (req, res) => {
      try {
        const { password } = input(passwordBody, req.body);
        res
          .status(202)
          .json(
            jobs.password(
              input(z.uuid(), req.params.id),
              principal(res),
              password,
            ),
          );
      } finally {
        req.body = undefined;
      }
    },
  );
  router.delete(
    "/imports/pdf/:id",
    guards.requireAuth,
    guards.csrfWrite,
    (req, res) => {
      jobs.discard(input(z.uuid(), req.params.id), principal(res));
      res.status(204).end();
    },
  );
  docs.add("/imports/pdf", "post", "Start private PDF extraction", {
    private: true,
    csrf: true,
    status: 202,
    query: Object.keys(statementUpload.shape),
    binaryUpload: true,
  });
  docs.add("/imports/pdf/{id}", "get", "Read the private PDF job status", {
    private: true,
  });
  docs.add(
    "/imports/pdf/{id}/password",
    "post",
    "Supply the password for a PDF job",
    {
      private: true,
      csrf: true,
      status: 202,
      body: passwordBody,
    },
  );
  docs.add(
    "/imports/pdf/{id}",
    "delete",
    "Cancel a PDF job and discard its draft",
    { private: true, csrf: true, status: 204 },
  );
  router.post(
    "/imports/extract",
    guards.requireAuth,
    guards.csrfWrite,
    (req, res, next) => {
      if (!req.is("application/octet-stream"))
        throw new ApiError(
          415,
          "STATEMENT_FORMAT",
          "Send a CSV or XLSX file as binary data.",
        );
      if (activeUploads >= 2)
        throw new ApiError(
          429,
          "STATEMENT_BUSY",
          "Statement extraction is busy. Try again shortly.",
        );
      activeUploads++;
      const timeout = setTimeout(() => req.destroy(), 15_000).unref();
      res.once("close", () => {
        clearTimeout(timeout);
        activeUploads--;
      });
      next();
    },
    raw({
      type: "application/octet-stream",
      limit: STATEMENT_MAX_BYTES,
      inflate: false,
    }),
    async (req, res) => {
      const { format, ...requested } = input(upload, req.query);
      const owner = principal(res);
      const statement = await setup(owner, requested);
      if (!Buffer.isBuffer(req.body)) throw invalid("Choose a statement file.");
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      try {
        const tables = await extractStatement(
          format,
          req.body,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const digest = createHash("sha256").update(req.body).digest("hex");
        const uploadId = drafts.add({
          workspaceId: owner.workspaceId,
          sessionId: owner.sessionId,
          format,
          digest,
          tables,
          spec: statement,
        });
        res.status(201).json({ uploadId, sheets: previewTables(tables) });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof StatementError) throw invalid(error.message);
        throw error;
      }
    },
  );
  docs.add(
    "/imports/extract",
    "post",
    "Extract a CSV or XLSX workbook into an expiring private draft",
    {
      private: true,
      csrf: true,
      status: 201,
      query: Object.keys(upload.shape),
      binaryUpload: true,
    },
  );
  router.post(
    "/imports/extract/:id/review",
    guards.requireAuth,
    guards.csrfWrite,
    async (req, res) => {
      const owner = principal(res);
      const id = input(z.uuid(), req.params.id);
      const draft = drafts.get(id, owner);
      const { destinationAccountId, acknowledgeAccountMismatch, ...mapping } =
        input(draftReviewBody, req.body);
      if (destinationAccountId && !draft.pdf)
        throw invalid("Destination changes are supported for PDF drafts.");
      const requested = {
        ...draft.spec,
        accountId: destinationAccountId ?? draft.spec.accountId,
      };
      const normalized = (() => {
        try {
          return normalizeTable(
            draft.tables,
            mapping,
            draft.spec.type === "credit",
            { period: draft.spec.period, pdf: draft.pdf },
          );
        } catch (error) {
          if (error instanceof StatementError) throw invalid(error.message);
          throw error;
        }
      })();
      if (draft.pdf?.omittedPages.length)
        normalized.summary.warnings.push(
          "PDF pages " +
            draft.pdf.omittedPages.join(", ") +
            " were excluded because their layout could not be read. Compare the imported rows with the statement.",
        );
      const extraction = {
        state: "completed",
        name: draft.format.toUpperCase() + " statement",
        key: draft.format + ":" + draft.digest + ":" + mapping.sheet,
        rows: normalized.rows,
      } as const;
      const previewId = randomUUID();
      const response = await readView(db, res, async (tx, workspace) => {
        const { data } = await snapshot(tx, workspace);
        const mismatch = destinationIssue(data, requested, draft.pdf);
        if (mismatch && !acknowledgeAccountMismatch)
          throw invalid(
            mismatch + " Choose another account or confirm the destination.",
          );
        const account = findOwned(data.accounts, requested.accountId);
        const destination = {
          ...requested,
          institution:
            account.institution ||
            (account.id === draft.spec.accountId
              ? draft.spec.institution
              : account.name),
        };
        if (!normalized.rows.length)
          return {
            state: "failed" as const,
            message:
              "No valid posting rows were found. Review the mapping and errors.",
            summary: normalized.summary,
          };
        const { context, rows } = makeReview(extraction, destination, data);
        const { check } = duplicateChecker(context, data, rows);
        return {
          state: "completed" as const,
          context: { ...context, previewId },
          mismatch,
          summary: normalized.summary,
          rows: rows.map((row) => ({
            ...row,
            duplicate: check(row),
          })),
        };
      });
      if (response.data.state === "completed") {
        const current = drafts.get(id, owner);
        current.review = {
          id: previewId,
          revision: response.revision,
          spec: {
            ...requested,
            institution: response.data.context.institution,
          },
          acknowledgedMismatch: response.data.mismatch,
          extraction,
          summary: normalized.summary,
        };
      } else draft.review = undefined;
      const returned =
        response.data.state === "completed" ? response.data.rows : [];
      logger.info(
        {
          format: draft.format,
          candidates: normalized.summary.extracted,
          normalized: normalized.rows.length,
          unresolved: normalized.summary.rejected.length,
          confirmedDuplicates: returned.filter(
            (row) => row.duplicate.status === "Confirmed",
          ).length,
          possibleDuplicates: returned.filter(
            (row) => row.duplicate.status === "Possible",
          ).length,
          returned: returned.length,
        },
        "Statement review prepared",
      );
      res.json(response);
    },
  );
  docs.add(
    "/imports/extract/{id}/review",
    "post",
    "Validate a column mapping and prepare a revision-bound statement review",
    {
      private: true,
      csrf: true,
      body: draftReviewBody,
    },
  );
  router.delete(
    "/imports/extract/:id",
    guards.requireAuth,
    guards.csrfWrite,
    (req, res) => {
      drafts.discard(input(z.uuid(), req.params.id), principal(res));
      res.status(204).end();
    },
  );
  docs.add(
    "/imports/extract/{id}",
    "delete",
    "Discard an unposted statement draft",
    {
      private: true,
      csrf: true,
      status: 204,
    },
  );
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
        const { check } = duplicateChecker(context, data, rows);
        return {
          state: demo.state,
          context,
          rows: rows.map((row) => ({
            ...row,
            duplicate: check(row),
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
    "Confirm reviewed statement rows atomically",
    confirm,
    (data, body, req, res) => {
      const staged =
        "previewId" in body
          ? drafts.reviewed(body.previewId, principal(res))
          : undefined;
      if (staged) {
        if (
          staged.review.revision !==
          Number(req.get("If-Match")?.replaceAll('"', ""))
        )
          throw new ApiError(
            412,
            "STALE_PREVIEW",
            "The workspace changed. Review the statement again.",
          );
        if (
          (staged.review.summary.rejected.length ||
            staged.review.summary.warnings.length) &&
          !("acknowledgeIssues" in body && body.acknowledgeIssues)
        )
          throw invalid(
            "Acknowledge the extraction and reconciliation warnings before posting.",
          );
        const mismatch = destinationIssue(
          data,
          staged.review.spec,
          staged.draft.pdf,
        );
        if (mismatch !== staged.review.acknowledgedMismatch)
          throw invalid(
            "The destination account details changed. Review the statement again.",
          );
      }
      const synthetic = "spec" in body ? extract(data, body.spec) : undefined;
      const review = staged
        ? makeReview(staged.review.extraction, staged.review.spec, data)
        : synthetic?.review;
      if (!review) {
        const demo = synthetic?.demo;
        return demo && "message" in demo
          ? demo.message
          : "No statement rows are available.";
      }
      const overrides = new Map(
        (body.rows ?? []).map((row) => [row.rowId, row]),
      );
      const availableRows = new Set(review.rows.map(({ rowId }) => rowId));
      if (
        body.rows &&
        (overrides.size !== body.rows.length ||
          body.rows.some((row) => !availableRows.has(row.rowId)))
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
        if (
          staged &&
          ((change.date !== undefined && change.date !== row.date) ||
            (change.amount !== undefined && change.amount !== row.amount) ||
            (change.description !== undefined &&
              change.description !== row.description))
        )
          throw invalid(
            "Extracted dates, amounts, and descriptions are fixed for this review.",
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
      if (typeof saved === "string") return saved;
      const posted = saved.data.transactions.length - data.transactions.length;
      const duplicates =
        saved.data.importBatches.find((batch) => batch.id === batchId)
          ?.skippedDuplicates ?? 0;
      const covered =
        (staged?.review.summary.extracted ?? rows.length) +
        (staged?.review.summary.completeness?.excludedByMapping ?? 0);
      return {
        ...saved,
        result: {
          id: batchId,
          posted,
          duplicates,
          excluded: covered - posted - duplicates,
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
