import { expect, it } from "vitest";
import { createDemoDataset } from "@/features/financial/seed";
import {
  cashFlow,
  csvText,
  makeReport,
  periodRange,
  reportTransactions,
  reportTypes,
  type Filters,
} from "./report-data";
import { recordLoanPayment } from "./loan-commands";

const filters: Filters = {
  account: "",
  category: "",
  subcategory: "",
  type: "",
  event: "",
  scope: "all",
};
it("derives the November baseline and supports every report and financial-year boundary", () => {
  const data = createDemoDataset(),
    range = periodRange("Current month", "2026-11");
  const summary = makeReport(
    "Income and expenses",
    data,
    range,
    filters,
    range.to,
  );
  expect(summary.metrics.map(({ value }) => value)).toEqual([
    8500000, 5050000, 3450000,
  ]);
  expect(
    reportTypes.every(
      (kind) =>
        makeReport(kind, data, range, filters, range.to).columns.length > 0,
    ),
  ).toBe(true);
  expect(periodRange("Indian financial year", "2026-02")).toEqual({
    from: "2025-04-01",
    to: "2026-03-31",
  });
  const event = makeReport(
    "Category spending",
    data,
    range,
    { ...filters, scope: "event" },
    range.to,
  );
  expect(event.metrics[0].value).toBe(1200000);
  const filtered = reportTransactions(data, range, {
    ...filters,
    category: "category-food-groceries",
  });
  expect(filtered.length).toBeGreaterThan(0);
  expect(
    filtered.every(
      (row) =>
        row.type === "refund" ||
        (row.type === "expense" &&
          row.categoryId === "category-food-groceries"),
    ),
  ).toBe(true);
});
it("keeps principal separate from interest and excludes internal asset transfers from consolidated cash", () => {
  const data = createDemoDataset(),
    loan = data.planning.loans[0];
  const result = recordLoanPayment(data, {
    loanId: loan.id,
    kind: "EMI",
    date: "2026-12-10",
    due: "2026-12-10",
    accountId: "salary",
    principal: 1500000,
    interest: 500000,
    fee: 0,
    notes: "",
  });
  if (typeof result === "string") throw Error(result);
  const entries = reportTransactions(
    result.data,
    periodRange("Current month", "2026-12"),
    filters,
  );
  const consolidated = cashFlow(result.data, entries, "");
  expect([
    consolidated.principal,
    consolidated.interest,
    consolidated.outflow,
  ]).toEqual([1500000, 500000, 2000000]);
  const transfer = data.transactions.find(
    (row) => row.type === "transfer" && row.destinationAccountId === "savings",
  )!;
  expect(cashFlow(data, [transfer], "").net).toBe(0);
  expect(cashFlow(data, [transfer], "savings").net).toBe(
    transfer.amountInPaise,
  );
});
it("escapes delimiters and formulas while preserving signed numeric amounts", () => {
  const csv = csvText([
    ["one,two", 'he said "yes"', "  =1+1", "\t@SUM(A1)", -12.5],
  ]);
  expect(csv).toBe(
    '\uFEFF"one,two","he said ""yes""","\'  =1+1","\'\t@SUM(A1)","-12.5"',
  );
});
