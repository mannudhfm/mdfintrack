import { performance } from "node:perf_hooks";
import assert from "node:assert/strict";
import type { MerchantRule } from "../../../frontend/src/features/financial/model.js";
import { createDemoDataset } from "../../../frontend/src/features/financial/seed.js";
import { createCategorizer } from "../../../frontend/src/features/statement-import/categorization.js";
import { prepareImport } from "../../../frontend/src/features/statement-import/import-commands.js";
import {
  duplicateChecker,
  makeReview,
} from "../../../frontend/src/features/statement-import/import-review.js";
import type {
  ExtractedRow,
  StatementSpec,
} from "../../../frontend/src/features/statement-import/statement-fixtures.js";
import {
  normalizeTable,
  previewTables,
} from "../../src/statements/normalize.js";
import { parseStatement } from "../../src/statements/parsers.js";
import { createApiFixture, origin } from "../support/api.js";
import { api, asset, write } from "../support/finance.js";

const cases = [
  ["UPI/123456789/Swiggy", "category-food-groceries"],
  ["POS Amazon Marketplace", "category-shopping"],
  ["NEFT/ABCD123456789/IRCTC", "category-transport"],
  ["Monthly rent", "category-housing"],
  ["Airtel broadband", "category-utilities"],
  ["Unrecognized recipient", ""],
  ["UPI/123456789/alex@upi", ""],
  ["Cash withdrawal", ""],
] as const;
const spec: StatementSpec = {
  accountId: "salary",
  institution: "Fictional",
  period: "2026-11",
  type: "bank",
  fixture: "everyday",
};
const original = { ...createDemoDataset(), merchantRules: [] };
const exactRules = Array.from({ length: 500 }, (_, index): MerchantRule => ({
  id: "benchmark-rule-" + index,
  match: index === 0 ? "Swiggy" : "Fictional merchant " + index,
  mode: "exact",
  direction: "debit",
  accountId: spec.accountId,
  categoryId: "category-food-groceries",
  priority: 50,
  active: true,
}));
const rowsFor = (size: number): ExtractedRow[] =>
  Array.from({ length: size }, (_, index) => {
    const description = cases[index % cases.length]![0];
    return {
      rowId: "sheet-1-row-" + (index + 2),
      date: "2026-11-" + String(10 + (index % 20)),
      merchant: description,
      description,
      direction: "debit",
      amount: 25_000 + index,
      reference: "FT" + String(index).padStart(8, "0"),
    };
  });
const csv = (rows: ExtractedRow[]) =>
  Buffer.from(
    "Date,Description,Debit,Reference\n" +
      rows
        .map((row) =>
          [
            row.date,
            row.description,
            (row.amount / 100).toFixed(2),
            row.reference,
          ].join(","),
        )
        .join("\n"),
  );
const timing = (start: number) =>
  Math.round((performance.now() - start) * 100) / 100;
for (const size of [100, 500, 1000, 2000, 5000]) {
  const labels = rowsFor(size);
  let rows = labels;
  let extracted: object | undefined;
  if (size <= 1000) {
    const table = await parseStatement("csv", csv(labels));
    const normalized = normalizeTable(
      table,
      previewTables(table)[0]!.mapping,
      false,
    );
    rows = normalized.rows;
    extracted = {
      expectedRows: size,
      extractedRows: rows.length,
      rejected: normalized.summary.rejected.length,
      dates: rows.filter((row, index) => row.date === labels[index]?.date)
        .length,
      amounts: rows.filter((row, index) => row.amount === labels[index]?.amount)
        .length,
      directions: rows.filter(
        (row, index) => row.direction === labels[index]?.direction,
      ).length,
      descriptions: rows.filter(
        (row, index) => row.description === labels[index]?.description,
      ).length,
      warnings: normalized.summary.warnings.length,
    };
  }
  let start = performance.now();
  const categorize = createCategorizer(original);
  const suggestions = rows.map((row) => categorize(row, spec.accountId));
  const categorizationMs = timing(start);
  start = performance.now();
  const categorizeWithRules = createCategorizer({
    ...original,
    merchantRules: exactRules,
  });
  const ruleSuggestions = rows.map((row) =>
    categorizeWithRules(row, spec.accountId),
  );
  const matches = ruleSuggestions.filter(
    (item) => item.source === "User merchant rule",
  ).length;
  const exactRuleLookupMs = timing(start);
  const extraction = {
    state: "completed",
    key: "benchmark-" + size,
    name: "Synthetic benchmark",
    rows,
  } as const;
  const review = makeReview(extraction, spec, original);
  start = performance.now();
  const { check } = duplicateChecker(review.context, original, review.rows);
  const duplicates = review.rows.map(check);
  const duplicateMs = timing(start);
  const reviewed = review.rows.map((row) =>
    row.categoryId && row.type === "expense"
      ? { ...row, classStatus: "Reviewed" as const, selected: true }
      : row,
  );
  const selected = reviewed.filter(({ selected }) => selected).length;
  start = performance.now();
  const post = prepareImport(original, {
    ...review,
    rows: reviewed,
    batchId: "benchmark",
    importedAt: "2026-12-01T00:00:00.000Z",
  });
  assert.equal(typeof post, "object");
  const confirmationMs = timing(start);
  const predicted = suggestions.filter((item) => item.categoryId).length;
  const correct = suggestions.filter(
    (item, index) =>
      (item.categoryId ?? "") === cases[index % cases.length]![1],
  ).length;
  const wrongHigh = suggestions.filter(
    (item, index) =>
      item.reliability === "High" &&
      item.categoryId !== cases[index % cases.length]![1],
  ).length;
  console.log(
    JSON.stringify({
      kind: "in-memory",
      size,
      extracted,
      categorizationMs,
      exactRuleLookupMs,
      exactRuleMatches: matches,
      exactRuleWrongHigh: ruleSuggestions.filter(
        (item, index) =>
          item.reliability === "High" &&
          item.categoryId !== cases[index % cases.length]![1],
      ).length,
      duplicateMs,
      confirmationMs,
      queries: 0,
      rssMiB: Math.round(process.memoryUsage().rss / 1024 ** 2),
      predicted,
      correct,
      wrongHigh,
      selected,
      unexpectedDuplicates: duplicates.filter(
        (item) => item.status !== "Unique",
      ).length,
    }),
  );
}

if (process.argv.includes("--postgres")) {
  const fixture = createApiFixture();
  let queries = 0;
  fixture.db.pool.on("connect", (client) => {
    const query = client.query;
    client.query = ((...args: unknown[]) => {
      queries++;
      return Reflect.apply(query, client, args);
    }) as typeof client.query;
  });
  try {
    await fixture.verify();
    for (const size of [100, 500, 1000]) {
      const owner = await fixture.register();
      await write(
        owner,
        "post",
        "/accounts",
        asset("salary", 5_000_000),
      ).expect(201);
      const uploaded = (
        await owner.agent
          .post(api + "/imports/extract")
          .query({
            format: "csv",
            type: "bank",
            accountId: "salary",
            period: spec.period,
            institution: spec.institution,
          })
          .set("Origin", origin)
          .set("X-CSRF-Token", owner.csrf)
          .type("application/octet-stream")
          .send(csv(rowsFor(size)))
          .expect(201)
      ).body;
      let start = performance.now();
      let before = queries;
      const claimed = (
        await write(
          owner,
          "post",
          "/imports/extract/" + uploaded.uploadId + "/review",
          uploaded.sheets[0].mapping,
        ).expect(200)
      ).body;
      const reviewMs = timing(start);
      const reviewQueries = queries - before;
      const rows = (
        claimed.data.rows as {
          rowId: string;
          type: string;
          categoryId: string;
        }[]
      )
        .filter((row) => row.type === "expense" && row.categoryId)
        .map(({ rowId, categoryId }) => ({
          rowId,
          categoryId,
          selected: true,
          type: "expense",
        }));
      start = performance.now();
      before = queries;
      const result = await write(
        owner,
        "post",
        "/imports/confirm",
        {
          rows,
          previewId: claimed.data.context.previewId,
          acknowledgeIssues: claimed.data.summary.warnings.length > 0,
        },
        claimed.revision,
      );
      console.log(
        JSON.stringify({
          kind: "postgres",
          size,
          reviewMs,
          reviewQueries,
          confirmationMs: timing(start),
          confirmationQueries: queries - before,
          httpStatus: result.status,
          posted: result.body.posted,
          rssMiB: Math.round(process.memoryUsage().rss / 1024 ** 2),
        }),
      );
      assert.equal(result.status, 201, result.body.error?.code);
    }
  } finally {
    await fixture.close();
  }
}
