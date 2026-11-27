import { expect, it } from "vitest";
import { createAppStore } from "@/app/store";
import { createDemoDataset } from "./seed";
import { financialRepository, STORAGE_KEY } from "./repository";
import { legacyDatasetSchema } from "./model";
import {
  indexById,
  monthRange,
  summarizeLedger,
  withinRange,
} from "./calculations";

it("migrates an existing Phase 2 dataset without changing the ledger, balances, IDs, or month", () => {
  const old = legacyDatasetSchema.parse(createDemoDataset());
  old.accounts = old.accounts.filter(({ type }) => type !== "loan");
  old.categories = old.categories.filter(
    ({ id }) => id !== "income-event-contribution",
  );
  const entries = [
    ...old.transactions,
    {
      ...old.transactions[0],
      id: "personal-demo-edit",
      merchant: "Custom demo merchant",
    },
  ];
  old.transactions = entries;
  let raw = JSON.stringify({ version: 1, data: old, month: "2026-11" });
  const repo = financialRepository(() => ({
    getItem: () => raw,
    setItem: (key, value) => {
      expect(key).toBe(STORAGE_KEY);
      raw = value;
    },
  }));
  const { data } = createAppStore(repo).getState().financial;
  expect(data.transactions).toEqual(entries);
  expect(data.accounts).toEqual(old.accounts);
  expect(data.categories).toEqual(expect.arrayContaining(old.categories));
  expect(data.events.map(({ id }) => id)).toContain("family-celebration");
  expect(JSON.parse(raw).version).toBe(3);
});

it("keeps a deliberately empty ledger empty and blocks invalid migrations without rewriting storage", () => {
  const old = legacyDatasetSchema.parse(createDemoDataset());
  old.accounts = old.accounts.filter(({ type }) => type !== "loan");
  old.transactions = [];
  let raw = JSON.stringify({ version: 1, data: old });
  const makeRepo = () =>
    financialRepository(() => ({
      getItem: () => raw,
      setItem: (_, value) => {
        raw = value;
      },
    }));
  expect(
    createAppStore(makeRepo()).getState().financial.data.transactions,
  ).toEqual([]);
  old.accounts = [];
  old.transactions = createDemoDataset().transactions;
  raw = JSON.stringify({ version: 1, data: old });
  const before = raw;
  expect(createAppStore(makeRepo()).getState().financial.storageBlocked).toBe(
    true,
  );
  expect(raw).toBe(before);
});

it("preserves the Phase 2 November totals after seeding event entities", () => {
  const data = createDemoDataset();
  const summary = summarizeLedger(
    withinRange(data.transactions, monthRange("2026-11")),
    indexById(data.transactions),
  );
  expect(summary).toEqual({
    income: 8500000,
    regular: 3850000,
    event: 1200000,
    expenses: 5050000,
    surplus: 3450000,
  });
});
