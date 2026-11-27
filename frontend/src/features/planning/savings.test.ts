import { expect, it } from "vitest";
import { createDemoDataset } from "@/features/financial/seed";
import {
  availableSavings,
  reservedSavings,
} from "@/features/financial/planning-calculations";
import { indexById, summarizeLedger } from "@/features/financial/calculations";
import { datasetIssue } from "@/features/financial/integrity";
import { allocateSavings } from "./savings-commands";

it("reserves existing money once and releases it without affecting any ledger balance", () => {
  const data = createDemoDataset(),
    goal = data.planning.goals[1];
  const row = {
    id: "test-reserve",
    goalId: goal.id,
    accountId: "savings",
    amount: 1000000,
    kind: "reserve" as const,
    date: "2026-11-27",
    notes: "",
  };
  const initial = availableSavings(data, "savings");
  const result = allocateSavings(data, row);
  if (typeof result === "string") throw Error(result);
  expect(datasetIssue(result.data)).toBeNull();
  expect(result.data.transactions).toEqual(data.transactions);
  expect(reservedSavings(result.data, { goalId: goal.id })).toBe(row.amount);
  expect(availableSavings(result.data, "savings")).toBe(initial - row.amount);
  expect(typeof allocateSavings(result.data, { ...row, amount: initial })).toBe(
    "string",
  );
  const released = allocateSavings(result.data, {
    ...row,
    id: "test-release",
    kind: "release",
  });
  if (typeof released === "string") throw Error(released);
  expect(released.data.transactions).toEqual(data.transactions);
  expect(availableSavings(released.data, "savings")).toBe(initial);
});

it("moves cash between assets and reserves it in one command", () => {
  const data = createDemoDataset();
  const row = {
    id: "test-transfer",
    goalId: data.planning.goals[1].id,
    accountId: "savings",
    amount: 50000,
    kind: "reserve" as const,
    date: "2026-11-28",
    notes: "",
  };
  const transferred = allocateSavings(data, row, "salary");
  if (typeof transferred === "string") throw Error(transferred);
  expect(datasetIssue(transferred.data)).toBeNull();
  expect(transferred.data.transactions.length).toBe(
    data.transactions.length + 1,
  );
  expect(
    summarizeLedger(
      transferred.data.transactions,
      indexById(transferred.data.transactions),
    ),
  ).toEqual(summarizeLedger(data.transactions, indexById(data.transactions)));
  expect(availableSavings(transferred.data, "savings")).toBe(
    availableSavings(data, "savings"),
  );
});
