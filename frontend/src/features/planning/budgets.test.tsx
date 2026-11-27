import { fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it } from "vitest";
import { createAppStore } from "@/app/store";
import { BudgetsPage } from "./budgets-page";
beforeEach(() => localStorage.clear());
it("edits a plan, retains ledger rows, and copies its allocation hierarchy to the next month", async () => {
  const store = createAppStore(),
    count = store.getState().financial.data.transactions.length;
  render(
    <Provider store={store}>
      <MemoryRouter>
        <BudgetsPage />
      </MemoryRouter>
    </Provider>,
  );
  expect(screen.getByText("₹6,500")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit budget" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Planned amount in INR"), {
    target: { value: "46000" },
  });
  fireEvent.submit(
    dialog.getByRole("button", { name: "Save" }).closest("form")!,
  );
  expect(screen.getByText("₹7,500")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next month" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Copy previous month budget" }),
  );
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: "Copy budget",
    }),
  );
  const next = store.getState().financial.data;
  expect(next.transactions).toHaveLength(count);
  expect(
    next.planning.budgets.find(({ month }) => month === "2026-12")?.amount,
  ).toBe(4600000);
  expect(
    next.planning.categoryBudgets.filter(({ month }) => month === "2026-12"),
  ).toHaveLength(9);
});
