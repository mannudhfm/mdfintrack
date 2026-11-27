import { expect, it } from "vitest";
import { createDemoDataset } from "@/features/financial/seed";
import { applyFinancialCommand } from "@/features/financial/state";
import {
  indexById,
  monthRange,
  summarizeAccount,
  summarizeLedger,
  withinRange,
} from "@/features/financial/calculations";
import {
  amortization,
  budgetOverview,
  listOccurrences,
} from "@/features/financial/planning-calculations";
import type { Dataset, Expense } from "@/features/financial/model";
import { saveRecurring, updateOccurrence } from "./recurring-commands";

const unwrap = (result: string | { data: Dataset }) => {
  if (typeof result === "string") throw Error(result);
  return result.data;
};
const sample = (data: Dataset) =>
  data.transactions.find(
    (row): row is Expense =>
      row.type === "expense" && row.source !== "statement",
  )!;

it("posts a ₹799 recurring expense exactly once and reopens it after ledger deletion", () => {
  const data = createDemoDataset(),
    range = monthRange("2026-12");
  const { item, occurrence } = listOccurrences(data, range, range.from).find(
    ({ item }) => item.amount === 79900,
  )!;
  const account = data.accounts.find(({ id }) => id === item.accountId)!;
  const transaction: Expense = {
    ...sample(data),
    id: "recurring-internet",
    source: "manual",
    date: occurrence.due,
    merchant: item.merchant,
    accountId: account.id,
    amountInPaise: 79900,
    categoryId: item.categoryId,
    subcategoryId: item.subcategoryId,
    eventId: undefined,
    vendorId: undefined,
    allocationId: undefined,
  };
  const next = unwrap(
    updateOccurrence(data, occurrence, { type: "record", transaction }),
  );
  expect(next.transactions.length - data.transactions.length).toBe(1);
  expect(
    summarizeAccount(account, next.transactions).position -
      summarizeAccount(account, data.transactions).position,
  ).toBe(-79900);
  expect(
    summarizeLedger(
      withinRange(next.transactions, range),
      indexById(next.transactions),
    ).regular,
  ).toBe(79900);
  expect(
    listOccurrences(next, range, range.from).find(
      (row) => row.occurrence.id === occurrence.id,
    )?.status,
  ).toBe("Paid");
  expect(
    typeof updateOccurrence(next, occurrence, { type: "record", transaction }),
  ).toBe("string");
  const deleted = unwrap(
    applyFinancialCommand(next, {
      kind: "delete-transactions",
      ids: [transaction.id],
    }),
  );
  expect(
    listOccurrences(deleted, range, range.from).find(
      (row) => row.occurrence.id === occurrence.id,
    )?.status,
  ).toBe("Upcoming");
});

it("preserves past occurrences when pausing and keeps skips out of the ledger", () => {
  const data = createDemoDataset(),
    range = monthRange("2026-12");
  const { item, occurrence } = listOccurrences(data, range, range.from)[0];
  const skipped = unwrap(updateOccurrence(data, occurrence, { type: "skip" }));
  expect(skipped.transactions).toEqual(data.transactions);
  const paused = unwrap(
    saveRecurring(skipped, { ...item, status: "Paused" }, "2027-01-15"),
  );
  expect(
    listOccurrences(paused, range, range.to).find(
      (row) => row.occurrence.id === occurrence.id,
    )?.status,
  ).toBe("Skipped");
  expect(
    listOccurrences(paused, monthRange("2027-02"), "2027-02-01").some(
      (row) => row.item.id === item.id,
    ),
  ).toBe(false);
});

it("excludes event spending from the regular budget and marks an exceeded regular limit", () => {
  const data = createDemoDataset(),
    range = monthRange("2026-11");
  const tx = sample(data);
  const next = unwrap(
    applyFinancialCommand(data, {
      kind: "save-transaction",
      row: {
        ...tx,
        id: "event-acceptance",
        source: "manual",
        date: "2026-11-27",
        amountInPaise: 500000,
        eventId: "family-celebration",
        vendorId: undefined,
        allocationId: undefined,
      },
    }),
  );
  expect(
    summarizeLedger(
      withinRange(next.transactions, range),
      indexById(next.transactions),
    ).event,
  ).toBe(1700000);
  expect(budgetOverview(next, "2026-11").actual).toBe(3850000);
  next.planning.budgets[0].amount = 3000000;
  expect(budgetOverview(next, "2026-11").status).toMatch(/Over/);
});

it("simulates a ₹50,000 prepayment without changing any saved finance record", () => {
  const data = createDemoDataset(),
    snapshot = structuredClone(data);
  const loan = data.planning.loans[0];
  const before = amortization(
    22500000,
    loan.annualBps,
    loan.emi,
    36,
    "2026-12-10",
    { finish: true },
  );
  const after = amortization(
    22500000,
    loan.annualBps,
    loan.emi,
    36,
    "2026-12-10",
    { finish: true, prepayment: 5000000, prepaymentDate: "2026-12-10" },
  );
  expect(after.length).toBeLessThan(before.length);
  expect(after.at(-1)?.closing).toBe(0);
  expect(data).toEqual(snapshot);
});
