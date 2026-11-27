import { fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it } from "vitest";
import { createAppStore } from "@/app/store";
import { createDemoDataset } from "@/features/financial/seed";
import { applyFinancialCommand } from "@/features/financial/state";
import {
  allocationFinancials,
  eventFinancials,
} from "@/features/financial/event-calculations";
import {
  indexById,
  monthRange,
  summarizeAccount,
  summarizeLedger,
  withinRange,
} from "@/features/financial/calculations";
import type { Dataset, Expense } from "@/features/financial/model";
import { EventsPage } from "./events-page";
import { EventDetailsPage } from "./event-details-page";

function changed(
  data: Dataset,
  command: Parameters<typeof applyFinancialCommand>[1],
) {
  const next = applyFinancialCommand(data, command);
  if (typeof next === "string") throw Error(next);
  return next.data;
}
beforeEach(() => localStorage.clear());

it("creates an event and opens its workspace and keyboard-accessible tabs", async () => {
  const store = createAppStore();
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/events"]}>
        <Routes>
          <Route path="/events" element={<EventsPage />} />
          <Route path="/events/:eventId" element={<EventDetailsPage />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Create event" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "Create event" }),
  );
  fireEvent.change(dialog.getByLabelText("Event name"), {
    target: { value: "Family lunch" },
  });
  fireEvent.change(dialog.getByLabelText("Planned budget in INR"), {
    target: { value: "100000" },
  });
  fireEvent.submit(
    dialog.getByRole("button", { name: "Save event" }).closest("form")!,
  );
  expect(
    await screen.findByRole("heading", { name: "Family lunch" }),
  ).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Overview" }), {
    key: "ArrowRight",
  });
  expect(screen.getByRole("tab", { name: "Expenses" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(store.getState().financial.data.events.at(-1)).toMatchObject({
    budget: 10000000,
  });
});

it("adds a non-duplicating event expense and then moves an existing expense without double counting", () => {
  const first = createDemoDataset();
  const event = { ...first.events[0], id: "new-party", budget: 10000000 };
  const data = changed(first, { kind: "save-event", event });
  const expense = data.transactions.find(
    (row): row is Expense =>
      row.type === "expense" && row.date === "2026-11-07",
  )!;
  const account = data.accounts.find(({ id }) => id === expense.accountId)!;
  const opening = summarizeAccount(account, data.transactions).position;
  const period = monthRange("2026-11");
  const summary = (value: Dataset) =>
    summarizeLedger(
      withinRange(value.transactions, period),
      indexById(value.transactions),
    );
  const paid = changed(data, {
    kind: "save-transaction",
    row: {
      ...expense,
      id: "event-payment",
      source: "manual",
      amountInPaise: 1000000,
      eventId: event.id,
    },
  });
  expect(eventFinancials(paid, event.id).netSpent).toBe(1000000);
  expect(event.budget - eventFinancials(paid, event.id).netSpent).toBe(9000000);
  expect(summary(paid).expenses - summary(data).expenses).toBe(1000000);
  expect(summary(paid).regular).toBe(summary(data).regular);
  expect(summarizeAccount(account, paid.transactions).position).toBe(
    opening - 1000000,
  );
  const reassigned = changed(paid, {
    kind: "assign-event",
    transactionId: expense.id,
    eventId: event.id,
    updatedAt: "2026-11-30T00:00:00Z",
  });
  expect(summary(reassigned).expenses).toBe(summary(paid).expenses);
  expect(reassigned.transactions).toHaveLength(paid.transactions.length);
  expect(summarizeAccount(account, reassigned.transactions).position).toBe(
    summarizeAccount(account, paid.transactions).position,
  );
  const archived = changed(reassigned, {
    kind: "save-event",
    event: { ...event, archived: true },
  });
  expect(eventFinancials(archived, event.id).rows.length).toBeGreaterThan(1);
  expect(
    applyFinancialCommand(archived, {
      kind: "save-transaction",
      row: { ...expense, id: "invalid-archived", eventId: event.id },
    }),
  ).toMatch(/accepts/);
});

it("requires intentional budget overruns and keeps transactions after allocation removal", () => {
  const data = createDemoDataset();
  const event = data.events[0];
  expect(
    applyFinancialCommand(data, {
      kind: "save-event",
      event: { ...event, budget: 10000 },
    }),
  ).toMatch(/Confirm/);
  const next = changed(data, {
    kind: "save-event",
    event: { ...event, budget: 10000 },
    allowOverrun: true,
  });
  const allocation = next.allocations[0];
  const amount = allocationFinancials(
    next.allocations,
    eventFinancials(next, event.id).rows,
    indexById(next.transactions),
  ).get(allocation.id)?.amount;
  expect(amount).toBeGreaterThan(0);
  const removed = changed(next, {
    kind: "save-allocation",
    allocation: { ...allocation, archived: true },
  });
  expect(removed.transactions).toEqual(data.transactions);
});
