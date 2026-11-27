import { expect, it } from "vitest";
import { createAppStore, selectMonth } from "@/app/store";
import { createDemoDataset } from "@/features/financial/seed";
import { financialRepository } from "@/features/financial/repository";
import { writeBackup, readBackup } from "./backup";
import { recordLoanPayment } from "./loan-commands";

function workspace() {
  let raw: string | null = null,
    fail = false;
  const repo = financialRepository(() => ({
    getItem: () => raw,
    setItem: (_, value) => {
      if (fail) throw Error("quota");
      raw = value;
    },
  }));
  return {
    store: createAppStore(repo),
    saved: () => raw,
    block: () => {
      fail = true;
    },
  };
}

it("round-trips all collections, restores the selected month and supports old snapshots", () => {
  const { store, saved } = workspace(),
    data = store.getState().financial.data;
  const file = writeBackup(
    data,
    "2026-06",
    "0.1.0",
    new Date("2026-11-27T00:00:00Z"),
  );
  const backup = readBackup(file);
  expect(backup.data).toEqual(data);
  expect(backup.exportedAt).toBe("2026-11-27T00:00:00.000Z");
  store.dispatch(selectMonth("2026-12"));
  expect(
    store.commitPlanning((current) => ({
      data: {
        ...current,
        planning: { ...current.planning, goals: [], savings: [] },
      },
      message: "Changed.",
    })),
  ).toBeUndefined();
  expect(
    store.restoreFinancialData(backup.data, backup.month!),
  ).toBeUndefined();
  expect(store.getState().financial.data).toEqual(data);
  expect(store.getState().workspace.month).toBe("2026-06");
  expect(JSON.parse(saved()!).month).toBe("2026-06");
  const old = {
    ...data,
    accounts: data.accounts.filter(({ type }) => type !== "loan"),
    planning: undefined,
  };
  expect(
    readBackup(JSON.stringify({ version: 2, data: old })).data.transactions,
  ).toEqual(data.transactions);
});

it("rejects corrupt, incompatible and invalid snapshots, and preserves live data on failed writes", () => {
  const { store, saved, block } = workspace();
  const data = createDemoDataset(),
    before = store.getState().financial.data,
    bytes = saved();
  expect(() => readBackup("{")).toThrow(/JSON/);
  expect(() => readBackup(JSON.stringify({ version: 30, data }))).toThrow(
    /unsupported/,
  );
  data.planning.savings[0].accountId = "missing";
  expect(() => readBackup(writeBackup(data, "2026-11", "0.1.0"))).toThrow(
    /relationships/,
  );
  expect(store.getState().financial.data).toBe(before);
  block();
  expect(store.restoreFinancialData(createDemoDataset(), "2026-06")).toMatch(
    /could not save/,
  );
  expect(store.getState().workspace.month).toBe("2026-11");
  expect(
    store.commitPlanning((current) =>
      recordLoanPayment(current, {
        loanId: current.planning.loans[0].id,
        kind: "EMI",
        date: "2026-12-10",
        due: "2026-12-10",
        accountId: "salary",
        principal: 1500000,
        interest: 500000,
        fee: 0,
        notes: "",
      }),
    ),
  ).toMatch(/could not save/);
  expect(store.getState().financial.data).toBe(before);
  expect(saved()).toBe(bytes);
  expect(store.getState().financial.notice).toBeUndefined();
});
