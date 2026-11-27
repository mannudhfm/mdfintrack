import { expect, it } from "vitest";
import { createDemoDataset } from "./seed";
import { restoreDataset, migrateV2 } from "./integrity";
import { versionTwoDatasetSchema } from "./model";
import {
  budgetOverview,
  scheduleDates,
  trackedWorth,
  loanEmi,
  amortization,
  reservedSavings,
} from "./planning-calculations";

it("preserves Phase 3 records and an intentionally empty ledger through the v3 migration", () => {
  const original = createDemoDataset();
  const old = versionTwoDatasetSchema.parse({
    ...original,
    accounts: original.accounts.filter(({ type }) => type !== "loan"),
    transactions: [],
  });
  const migrated = migrateV2(old)!;
  expect(migrated.transactions).toEqual([]);
  expect(migrated.accounts).toEqual(old.accounts);
  expect(migrated.events).toEqual(old.events);
  expect(migrated.planning.budgets[0].amount).toBe(4500000);
  expect(restoreDataset(original)).toEqual(original);
});

it("preserves the November regular budget with refund netting and no duplicated subcategory caps", () => {
  const data = createDemoDataset();
  data.planning.categoryBudgets.push({
    id: "groceries",
    month: "2026-11",
    categoryId: "category-food-groceries",
    subcategoryId: "category-food-groceries-0",
    amount: 210000,
  });
  const report = budgetOverview(data, "2026-11");
  expect(report).toMatchObject({
    actual: 3850000,
    remaining: 650000,
    allocated: 4500000,
  });
  expect(report.rows.find(({ label }) => label === "Shopping")?.actual).toBe(
    400000,
  );
  expect(
    report.rows.find(({ allocation }) => allocation.id === "groceries")?.actual,
  ).toBeGreaterThan(0);
});

it("anchors month-end recurrence across leap and short months", () => {
  const template = createDemoDataset().planning.recurring[0];
  const anchor = "2028-01-31";
  expect(
    scheduleDates(
      { ...template, anchor, firstDue: anchor, start: anchor },
      { from: "2028-01-01", to: "2028-04-30" },
    ),
  ).toEqual(["2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"]);
  expect(
    scheduleDates(
      {
        ...template,
        anchor: "2027-01-31",
        firstDue: "2027-01-31",
        start: "2027-01-31",
      },
      { from: "2027-02-01", to: "2027-03-31" },
    ),
  ).toEqual(["2027-02-28", "2027-03-31"]);
});

it("closes rounded zero-interest schedules and excludes virtual reserves from net worth", () => {
  const data = createDemoDataset();
  const rows = amortization(10001, 0, loanEmi(10001, 0, 3), 3, "2026-11-30", {
    finish: true,
  });
  expect(rows.map(({ paid }) => paid)).toEqual([3334, 3334, 3333]);
  expect(rows.at(-1)?.closing).toBe(0);
  expect(reservedSavings(data)).toBeGreaterThan(0);
  expect(
    trackedWorth({ ...data, planning: { ...data.planning, savings: [] } }),
  ).toEqual(trackedWorth(data));
});
