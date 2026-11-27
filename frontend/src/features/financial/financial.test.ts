import { describe, expect, it, vi } from "vitest";
import { createAppStore, selectMonth } from "@/app/store";
import {
  indexById,
  monthRange,
  percentageChange,
  remainingRefund,
  summarizeAccount,
  summarizeLedger,
  totalsByCategory,
  withinRange,
} from "./calculations";
import { createDemoDataset } from "./seed";
import { applyFinancialCommand, execute } from "./state";
import { financialRepository, STORAGE_KEY } from "./repository";
import { restoreDataset } from "./integrity";
import {
  rupeesToPaise,
  type Dataset,
  type Expense,
  type Transaction,
} from "./model";
import { inr } from "@/utils/format";

const month = "2026-11";
function setup() {
  const data = createDemoDataset();
  const original = data.transactions.find(
    (entry): entry is Expense =>
      entry.type === "expense" && entry.id === month + "-event-0",
  )!;
  const posted = {
    ...original,
    id: "refund-test",
    type: "refund",
    amountInPaise: 10000,
    originalTransactionId: original.id,
    date: "2026-12-01",
  } satisfies Transaction;
  return { data, original, posted };
}

function result(
  data: Dataset,
  command: Parameters<typeof applyFinancialCommand>[1],
) {
  const value = applyFinancialCommand(data, command);
  if (typeof value === "string") throw new Error(value);
  return value.data;
}

describe("shared finance", () => {
  it("seeds referentially valid Phase 1 totals and six-month history", () => {
    const { data } = setup();
    expect(restoreDataset(data)).toEqual(data);
    const index = indexById(data.transactions),
      rows = withinRange(data.transactions, monthRange(month));
    expect(summarizeLedger(rows, index)).toEqual({
      income: 8500000,
      regular: 3850000,
      event: 1200000,
      expenses: 5050000,
      surplus: 3450000,
    });
    expect(
      totalsByCategory(rows, index, "regular").get("category-shopping")?.amount,
    ).toBe(400000);
    expect(
      new Set(data.transactions.map(({ date }) => date.slice(0, 7))).size,
    ).toBeGreaterThanOrEqual(6);
    expect(percentageChange(900, 0)).toBeNull();
    expect(summarizeLedger([], index)).toEqual({
      income: 0,
      regular: 0,
      event: 0,
      expenses: 0,
      surplus: 0,
    });
  });

  it("recognizes partial and multiple linked event refunds on the posting date", () => {
    const { data, original, posted } = setup();
    const partial = { ...posted, id: "partial-2", amountInPaise: 20000 };
    const first = result(data, { kind: "save-transaction", row: posted });
    const next = result(first, { kind: "save-transaction", row: partial });
    const index = indexById(next.transactions);
    expect(
      summarizeLedger(withinRange(next.transactions, monthRange(month)), index)
        .event,
    ).toBe(1200000);
    expect(
      summarizeLedger(
        withinRange(next.transactions, monthRange("2026-12")),
        index,
      ),
    ).toEqual({
      income: 0,
      regular: 0,
      event: -30000,
      expenses: -30000,
      surplus: 30000,
    });
    expect(
      totalsByCategory([posted, partial], index, "event").get(
        original.categoryId,
      )?.amount,
    ).toBe(-30000);
    expect(remainingRefund(original, next.transactions)).toBe(
      original.amountInPaise - 30000,
    );
    expect(
      applyFinancialCommand(next, {
        kind: "save-transaction",
        row: { ...posted, id: "excess", amountInPaise: original.amountInPaise },
      }),
    ).toMatch(/refund/i);
    expect(
      applyFinancialCommand(next, {
        kind: "delete-transactions",
        ids: [original.id],
      }),
    ).toMatch(/refund/i);
    expect(
      applyFinancialCommand(next, {
        kind: "save-transaction",
        row: { ...original, amountInPaise: 20000 },
      }),
    ).toMatch(/refund/i);
    expect(
      result(next, {
        kind: "delete-transactions",
        ids: [original.id, posted.id, partial.id],
      }).transactions,
    ).toHaveLength(data.transactions.length - 1);
  });

  it("applies purchases, repayments, transfers and refunds to the two account positions", () => {
    const { data } = setup();
    const bank = data.accounts.find(({ id }) => id === "salary")!;
    const credit = data.accounts.find(({ id }) => id === "credit")!;
    const purchase = data.transactions.find(
      (row): row is Expense =>
        row.id === month + "-returned" && row.type === "expense",
    )!;
    const refund = data.transactions.find(
      (row) => row.id === month + "-refund",
    )!;
    const repayment = data.transactions.find(
      (row) => row.id === month + "-repayment",
    )!;
    const transfer = data.transactions.find(
      (row) => row.id === month + "-transfer",
    )!;
    expect(summarizeAccount(credit, [purchase]).outstanding).toBe(
      credit.openingBalance + 45000,
    );
    expect(
      summarizeAccount(credit, [purchase, refund, repayment]).outstanding,
    ).toBe(credit.openingBalance - 320000);
    expect(summarizeAccount(bank, [transfer, repayment]).outflows).toBe(
      1120000,
    );
    expect(summarizeAccount(data.accounts[1], [transfer]).inflows).toBe(800000);
    expect(
      summarizeLedger([transfer, repayment], indexById(data.transactions))
        .expenses,
    ).toBe(0);
    const edited = result(data, {
      kind: "save-transaction",
      row: { ...repayment, amountInPaise: 330000 },
    });
    expect(
      summarizeAccount(credit, edited.transactions).position -
        summarizeAccount(credit, data.transactions).position,
    ).toBe(10000);
    expect(
      summarizeAccount(bank, edited.transactions).position -
        summarizeAccount(bank, data.transactions).position,
    ).toBe(-10000);
    const deleted = result(edited, {
      kind: "delete-transactions",
      ids: [repayment.id],
    });
    expect(
      summarizeAccount(credit, deleted.transactions).position -
        summarizeAccount(credit, edited.transactions).position,
    ).toBe(-330000);
  });

  it("keeps dates, historical openings, stable identifiers and category references valid", () => {
    const { data, original } = setup();
    const account = data.accounts[0];
    expect(
      applyFinancialCommand(data, {
        kind: "save-account",
        account: { ...account, openingDate: "2026-02-01" },
      }),
    ).toMatch(/fixed/);
    expect(
      applyFinancialCommand(data, {
        kind: "save-transaction",
        row: { ...original, date: "2025-12-31" },
      }),
    ).toMatch(/opening/);
    const moved = result(data, {
      kind: "assign-category",
      ids: [original.id],
      categoryId: "category-housing",
    });
    const changed = moved.transactions.find((row) => row.id === original.id);
    expect(changed).toMatchObject({
      categoryId: "category-housing",
      source: original.source,
    });
    expect(
      applyFinancialCommand(data, {
        kind: "assign-category",
        ids: [original.id],
        categoryId: "income-salary",
      }),
    ).toMatch(/type/);
    const category = moved.categories.find(
      ({ id }) => id === "category-housing",
    )!;
    const archived = result(moved, {
      kind: "save-category",
      category: { ...category, archived: true, name: "Home" },
    });
    expect(
      restoreDataset(archived)?.transactions.find(
        ({ id }) => id === original.id,
      ),
    ).toEqual(changed);
    const newAccount = { ...account, id: "new", name: "Wallet" };
    const added = result(data, { kind: "save-account", account: newAccount });
    expect(
      result(added, {
        kind: "save-account",
        account: { ...newAccount, archived: true },
      }).accounts.at(-1)?.archived,
    ).toBe(true);
    expect(
      applyFinancialCommand(data, {
        kind: "save-account",
        account: { ...account, archived: true },
      }),
    ).toMatch(/unused/);
  });

  it("converts rupees without floating accumulation and rejects bad precision", () => {
    expect(rupeesToPaise("12.07")).toBe(1207);
    expect(rupeesToPaise("0.001")).toBeNull();
    expect(rupeesToPaise("9007199254740992")).toBeNull();
    expect(rupeesToPaise("-2.50", true)).toBe(-250);
    expect(inr(12345678)).toBe("₹1,23,456.78");
    expect(inr(7)).toBe("₹0.07");
  });

  it("restores intentional emptiness, preferences, handles invalid saves, and resets explicitly", () => {
    const map = new Map<string, string>();
    const adapter = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    };
    const repository = financialRepository(() => adapter);
    const store = createAppStore(repository);
    const ids = store
      .getState()
      .financial.data.transactions.map(({ id }) => id);
    store.dispatch(execute({ kind: "delete-transactions", ids }));
    store.dispatch(selectMonth("2027-02"));
    expect(createAppStore(repository).getState()).toMatchObject({
      financial: { data: { transactions: [] } },
      workspace: { month: "2027-02" },
    });
    const invalid = '{"version":42,"data":{}}';
    map.set(STORAGE_KEY, invalid);
    const recovered = createAppStore(repository);
    expect(recovered.getState().financial.storageBlocked).toBe(true);
    expect(map.get(STORAGE_KEY)).toBe(invalid);
    expect(recovered.resetDemoData()).toBeUndefined();
    expect(
      createAppStore(repository).getState().financial.data.transactions,
    ).toHaveLength(ids.length);
    const unavailable = financialRepository(() => ({
      ...adapter,
      setItem: vi.fn(() => {
        throw new Error("quota");
      }),
    }));
    const unsaved = createAppStore(unavailable);
    unsaved.dispatch(selectMonth("2027-05"));
    expect(unsaved.getState().financial.storageIssue).toMatch(/could not save/);
  });

  it("reports a stale browser snapshot instead of overwriting newer saved data", () => {
    const first = createAppStore(financialRepository());
    const second = createAppStore(financialRepository());
    first.dispatch(selectMonth("2027-03"));
    second.dispatch(selectMonth("2027-04"));
    expect(second.getState().financial.storageIssue).toMatch(/Another tab/);
    expect(
      createAppStore(financialRepository()).getState().workspace.month,
    ).toBe("2027-03");
  });
});
