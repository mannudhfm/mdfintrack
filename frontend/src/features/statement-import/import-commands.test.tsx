import { fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it } from "vitest";
import { createAppStore } from "@/app/store";
import {
  indexById,
  monthRange,
  summarizeAccount,
  summarizeLedger,
  withinRange,
} from "@/features/financial/calculations";
import { createDemoDataset } from "@/features/financial/seed";
import { financialRepository } from "@/features/financial/repository";
import { execute } from "@/features/financial/state";
import type { Dataset } from "@/features/financial/model";
import { prepareImport, prepareUndo, undoInspection } from "./import-commands";
import {
  duplicateStatus,
  makeReview,
  type ImportRequest,
} from "./import-review";
import { makeFixture, type StatementSpec } from "./statement-fixtures";
import { StatementImportPage } from "./statement-import-page";

const base: StatementSpec = {
  institution: "SBI",
  accountId: "salary",
  period: "2026-11",
  type: "bank",
  fixture: "everyday",
};
const importedAt = "2026-11-01T00:00:00Z";
function request(
  data: Dataset,
  spec = base,
  batchId = "batch-first",
): ImportRequest {
  const extraction = makeFixture(spec);
  if (extraction.state !== "completed") throw Error("Expected results");
  return { ...makeReview(extraction, spec, data), batchId, importedAt };
}
function prepared(result: ReturnType<typeof prepareImport>) {
  if (typeof result === "string") throw Error(result);
  return result.data;
}
const november = (data: Dataset) =>
  summarizeLedger(
    withinRange(data.transactions, monthRange("2026-11")),
    indexById(data.transactions),
  );
beforeEach(() => localStorage.clear());

it("commits three fixtures to the ledger, persists metadata, detects a repeat, and safely undoes", () => {
  const store = createAppStore(),
    previous = store.getState().financial.data;
  const incoming = request(previous);
  expect(store.commitStatementImport(incoming)).toBeUndefined();
  const after = store.getState().financial.data;
  expect(after.transactions.length - previous.transactions.length).toBe(3);
  expect(november(after).expenses - november(previous).expenses).toBe(324900);
  expect(november(after).income).toBe(november(previous).income);
  expect(
    summarizeAccount(after.accounts[0], previous.transactions).position -
      summarizeAccount(after.accounts[0], after.transactions).position,
  ).toBe(324900);
  expect(after.transactions.at(-1)).toMatchObject({
    source: "statement_import",
    statement: {
      batchId: incoming.batchId,
      rowId: "row-3",
      description: "AIRTEL FIBER BILL PAYMENT",
      direction: "debit",
    },
  });
  expect(createAppStore().getState().financial.data.importBatches).toHaveLength(
    1,
  );
  expect(store.commitStatementImport(incoming)).toMatch(/already/);
  const repeat = request(after, base, "repeat");
  expect(
    repeat.rows.every(
      (row) =>
        duplicateStatus(row, repeat.context, after, repeat.rows).status ===
        "Confirmed",
    ),
  ).toBe(true);
  expect(
    store.commitStatementImport({
      ...repeat,
      rows: repeat.rows.map((row) => ({
        ...row,
        selected: true,
        keepSeparate: true,
      })),
    }),
  ).toMatch(/previously imported/);
  expect(store.undoStatementImport(incoming.batchId)).toBeUndefined();
  const final = createAppStore().getState().financial.data;
  expect(november(final)).toEqual(november(previous));
  expect(final.transactions).toEqual(previous.transactions);
  expect(final.importBatches[0].undoneAt).toBeTruthy();
});

it("rejects a partial or invalid batch atomically and never claims a failed storage write", () => {
  let saved: string | null = null,
    denyWrites = false;
  const repository = financialRepository(() => ({
    getItem: () => saved,
    setItem: (_, value) => {
      if (denyWrites) throw Error("quota");
      saved = value;
    },
  }));
  const store = createAppStore(repository),
    initial = store.getState().financial.data,
    starter = request(initial);
  const invalid = {
    ...starter,
    rows: starter.rows.map((row, i) =>
      i === 1 ? { ...row, categoryId: "income-salary" } : row,
    ),
  };
  expect(store.commitStatementImport(invalid)).toMatch(/compatible/);
  expect(store.getState().financial.data).toEqual(initial);
  const before = saved;
  denyWrites = true;
  expect(store.commitStatementImport(starter)).toMatch(/were not changed/);
  expect(saved).toBe(before);
  expect(store.getState().financial.data).toEqual(initial);
  denyWrites = false;
  expect(store.commitStatementImport(starter)).toBeUndefined();
  denyWrites = true;
  expect(store.undoStatementImport(starter.batchId)).toMatch(
    /were not changed/,
  );
  expect(
    store.getState().financial.data.importBatches[0].undoneAt,
  ).toBeUndefined();
});

it("blocks undo after an edit or an outside refund and leaves other records intact", () => {
  const store = createAppStore();
  const incoming = request(store.getState().financial.data);
  expect(store.commitStatementImport(incoming)).toBeUndefined();
  const after = store.getState().financial.data;
  const row = after.transactions.find(
    ({ id }) => id === after.importBatches[0].receipts[0].id,
  )!;
  const edited = {
    ...after,
    transactions: after.transactions.map((item) =>
      item.id === row.id ? { ...item, editRevision: 1 } : item,
    ),
  };
  expect(undoInspection(edited, incoming.batchId).issue).toMatch(/edited/);
  store.dispatch(
    execute({
      kind: "save-transaction",
      row: {
        id: "refund-after-import",
        type: "refund",
        source: "manual",
        accountId: row.accountId,
        merchant: "Demo refund",
        amountInPaise: 10000,
        date: "2026-11-29",
        paymentMethod: "Bank transfer",
        originalTransactionId: row.id,
        description: "",
        notes: "",
        createdAt: importedAt,
        updatedAt: importedAt,
      },
    }),
  );
  expect(
    prepareUndo(
      store.getState().financial.data,
      incoming.batchId,
      "2026-12-01T00:00:00Z",
    ),
  ).toMatch(/linked refund/);
  expect(
    store
      .getState()
      .financial.data.transactions.some(({ id }) => id === row.id),
  ).toBe(true);
});

it("accepts explicitly separate identical expenses and reconciles the two sides of an owned-account transfer", () => {
  const data = createDemoDataset();
  const mixedSpec = { ...base, fixture: "mixed" as const };
  const mixed = request(data, mixedSpec, "mixed");
  const pair = mixed.rows.filter(
    ({ merchant }) => merchant === "Parking ticket",
  );
  const legitimate: ImportRequest = {
    ...mixed,
    rows: mixed.rows.map((row) => ({
      ...row,
      selected: pair.includes(row),
      keepSeparate: pair.includes(row),
    })),
  };
  expect(
    prepared(prepareImport(data, legitimate)).transactions.length -
      data.transactions.length,
  ).toBe(2);
  const outgoing: ImportRequest = {
    ...mixed,
    rows: mixed.rows.map((row) =>
      row.merchant === "Own account transfer" && row.direction === "debit"
        ? {
            ...row,
            selected: true,
            type: "transfer",
            classStatus: "Reviewed",
            counterpartId: "savings",
            keepSeparate: true,
          }
        : { ...row, selected: false },
    ),
  };
  const after = prepared(prepareImport(data, outgoing));
  expect(november(after)).toEqual(november(data));
  const other = request(
    after,
    { ...mixedSpec, accountId: "savings" },
    "opposite",
  );
  const credit = other.rows.find(
    (row) =>
      row.merchant === "Own account transfer" && row.direction === "credit",
  )!;
  const reconciled = {
    ...credit,
    type: "transfer" as const,
    classStatus: "Reviewed" as const,
    counterpartId: "salary",
    keepSeparate: true,
    selected: true,
  };
  const review = {
    ...other,
    rows: other.rows.map((row) =>
      row === credit ? reconciled : { ...row, selected: false },
    ),
  };
  expect(
    duplicateStatus(reconciled, review.context, after, review.rows).status,
  ).toBe("Confirmed");
  expect(prepareImport(after, review)).toMatch(/opposite statement side/);
  const uncertain = {
    ...reconciled,
    reference: "another-reference",
    keepSeparate: false,
  };
  const uncertainReview = {
    ...review,
    rows: review.rows.map((row) => (row === reconciled ? uncertain : row)),
  };
  expect(
    duplicateStatus(uncertain, review.context, after, uncertainReview.rows)
      .status,
  ).toBe("Possible");
  expect(prepareImport(after, uncertainReview)).toMatch(/possible duplicate/);
});

it("shows confirmed import history and performs a safe undo from the wizard", async () => {
  const store = createAppStore(),
    start = store.getState().financial.data.transactions.length;
  const router = createMemoryRouter(
    [{ path: "/import", element: <StatementImportPage /> }],
    { initialEntries: ["/import"] },
  );
  render(
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Use demo statement" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Continue to classification" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Review transactions" }));
  fireEvent.click(screen.getByRole("button", { name: "Review confirmation" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
  expect(
    await screen.findByRole("heading", { name: "Import complete" }),
  ).toBeInTheDocument();
  expect(store.getState().financial.data.transactions).toHaveLength(start + 3);
  fireEvent.click(screen.getByRole("button", { name: "Undo import" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "Undo import" }),
  );
  expect(dialog.getByText(/balance change/i)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Confirm undo" }));
  expect(
    await screen.findByText("Undone", { exact: true }),
  ).toBeInTheDocument();
  expect(store.getState().financial.data.transactions).toHaveLength(start);
});
