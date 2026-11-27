import { fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it } from "vitest";
import { createAppStore } from "@/app/store";
import { createDemoDataset } from "@/features/financial/seed";
import { applyFinancialCommand } from "@/features/financial/state";
import {
  contributionFinancials,
  eventFinancials,
  vendorFinancials,
} from "@/features/financial/event-calculations";
import { indexById, summarizeAccount } from "@/features/financial/calculations";
import {
  CONTRIBUTION_CATEGORY,
  type Dataset,
  type Expense,
} from "@/features/financial/model";
import { ContributionsTab, VendorsTab } from "./event-participants";

function changed(
  data: Dataset,
  command: Parameters<typeof applyFinancialCommand>[1],
) {
  const next = applyFinancialCommand(data, command);
  if (typeof next === "string") throw Error(next);
  return next.data;
}
beforeEach(() => localStorage.clear());

it("tracks an advance and subsequent vendor refund through the existing ledger", () => {
  const data = createDemoDataset(),
    eventId = data.events[0].id;
  const original = data.transactions.find(
    (row): row is Expense => row.type === "expense" && row.eventId === eventId,
  )!;
  const vendor = {
    ...data.vendors[0],
    id: "demo-vendor-test",
    agreed: 6000000,
  };
  const planned = changed(data, { kind: "save-vendor", vendor });
  expect(planned.transactions).toHaveLength(data.transactions.length);
  const payment = {
    ...original,
    id: "vendor-advance",
    vendorId: vendor.id,
    amountInPaise: 2000000,
  };
  const paid = changed(planned, { kind: "save-transaction", row: payment });
  expect(
    vendorFinancials(vendor, paid.transactions, indexById(paid.transactions)),
  ).toMatchObject({ paid: 2000000, pending: 4000000 });
  expect(
    eventFinancials(paid, eventId).netSpent -
      eventFinancials(data, eventId).netSpent,
  ).toBe(2000000);
  const refunded = changed(paid, {
    kind: "save-transaction",
    row: {
      ...payment,
      id: "vendor-refund",
      type: "refund",
      originalTransactionId: payment.id,
      amountInPaise: 50000,
    },
  });
  expect(
    vendorFinancials(
      vendor,
      refunded.transactions,
      indexById(refunded.transactions),
    ),
  ).toMatchObject({ paid: 1950000, pending: 4050000, refunds: 50000 });
});

it("keeps promises outside cash flow and posts one received contribution as dedicated income", () => {
  const data = createDemoDataset(),
    eventId = data.events[0].id;
  const promise = {
    id: "demo-receipt-promise",
    eventId,
    name: "Demo family",
    promised: 1500000,
    notes: "",
    cancelled: false,
  };
  const planned = changed(data, {
    kind: "save-contribution",
    contribution: promise,
  });
  const bank = data.accounts[0];
  const before = summarizeAccount(bank, planned.transactions).position;
  expect(contributionFinancials(promise, planned.transactions)).toMatchObject({
    received: 0,
    pending: 1500000,
  });
  const settled = changed(planned, {
    kind: "save-transaction",
    row: {
      id: "receipt-test",
      type: "income",
      merchant: "Demo family",
      source: "manual",
      accountId: bank.id,
      date: "2026-11-24",
      amountInPaise: 1000000,
      paymentMethod: "Bank transfer",
      description: "",
      notes: "",
      eventId,
      contributionId: promise.id,
      categoryId: CONTRIBUTION_CATEGORY,
      createdAt: "2026-11-24T12:00:00Z",
      updatedAt: "2026-11-24T12:00:00Z",
    },
  });
  expect(settled.transactions.length - planned.transactions.length).toBe(1);
  expect(summarizeAccount(bank, settled.transactions).position - before).toBe(
    1000000,
  );
  expect(contributionFinancials(promise, settled.transactions)).toMatchObject({
    received: 1000000,
    pending: 500000,
    status: "Partially received",
  });
  expect(eventFinancials(settled, eventId).gross).toBe(
    eventFinancials(planned, eventId).gross,
  );
  expect(
    eventFinancials(planned, eventId).netCost -
      eventFinancials(settled, eventId).netCost,
  ).toBe(1000000);
});

it("posts exactly one linked payment through the prefilled vendor form", async () => {
  const store = createAppStore();
  const data = store.getState().financial.data;
  render(
    <Provider store={store}>
      <MemoryRouter>
        <VendorsTab event={data.events[0]} />
      </MemoryRouter>
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "Add transaction" }),
  );
  expect(dialog.getByLabelText("Amount in rupees")).toHaveValue("7500");
  fireEvent.submit(
    dialog.getByRole("button", { name: "Add transaction" }).closest("form")!,
  );
  expect(await screen.findByText("Paid", { exact: true })).toBeInTheDocument();
  expect(store.getState().financial.data.transactions).toHaveLength(
    data.transactions.length + 1,
  );
  expect(store.getState().financial.data.transactions.at(-1)).toMatchObject({
    vendorId: data.vendors[0].id,
    eventId: data.events[0].id,
  });
});

it("creates a contribution and records a receipt with the system category prefilled", async () => {
  const store = createAppStore();
  const data = store.getState().financial.data;
  render(
    <Provider store={store}>
      <MemoryRouter>
        <ContributionsTab event={data.events[0]} />
      </MemoryRouter>
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Add contribution" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "Add contribution" }),
  );
  fireEvent.change(dialog.getByLabelText("Contributor"), {
    target: { value: "Demo relative" },
  });
  fireEvent.change(dialog.getByLabelText("Promised amount in INR"), {
    target: { value: "15000" },
  });
  fireEvent.submit(
    dialog.getByRole("button", { name: "Save contribution" }).closest("form")!,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Record receipt" }),
  );
  const receipt = within(
    await screen.findByRole("dialog", { name: "Add transaction" }),
  );
  expect(receipt.getByLabelText("Income category")).toHaveValue(
    CONTRIBUTION_CATEGORY,
  );
  fireEvent.change(receipt.getByLabelText("Amount in rupees"), {
    target: { value: "10000" },
  });
  fireEvent.submit(
    receipt.getByRole("button", { name: "Add transaction" }).closest("form")!,
  );
  expect(
    await screen.findByText("Partially received", { exact: true }),
  ).toBeInTheDocument();
  expect(store.getState().financial.data.transactions).toHaveLength(
    data.transactions.length + 1,
  );
});
