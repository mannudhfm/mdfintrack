import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it } from "vitest";
import { createAppStore } from "@/app/store";
import { summarizeAccount } from "@/features/financial/calculations";
import { execute } from "@/features/financial/state";
import { AppShell } from "@/layouts/app-shell";
import { Dashboard } from "./dashboard";
import "@/features/transactions/transaction-form";

function renderDashboard() {
  const store = createAppStore();
  render(
    <Provider store={store}>
      <MemoryRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Dashboard />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  return store;
}

beforeEach(() => localStorage.clear());

it("updates the period and category scope while persisting the theme", () => {
  const store = renderDashboard();
  const breakdown = screen
    .getByRole("heading", { name: "Spending breakdown" })
    .closest("section")!;
  fireEvent.change(screen.getByLabelText("Expense scope"), {
    target: { value: "event" },
  });
  expect(within(breakdown).getByText("₹12,000")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Dashboard month"), {
    target: { value: "2026-06" },
  });
  expect(screen.queryByLabelText("Header month")).not.toBeInTheDocument();
  expect(store.getState().workspace.month).toBe("2026-06");
  expect(within(breakdown).getByText("₹2,280")).toBeInTheDocument();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Switch to light mode" })[0],
  );
  expect(document.documentElement).toHaveAttribute("data-theme", "light");
  expect(localStorage.getItem("mdft-theme")).toBe("light");
});

it("adds a validated demo transaction and updates the selected dashboard", async () => {
  const user = userEvent.setup();
  const store = renderDashboard();
  const initial = store.getState().financial.data;
  const bank = initial.accounts.find(({ id }) => id === "salary")!;
  const start = summarizeAccount(bank, initial.transactions).position;
  await act(async () => {
    await user.click(screen.getByRole("button", { name: "Add transaction" }));
  });
  const dialog = await screen.findByRole("dialog");
  await user.click(
    within(dialog).getByRole("button", { name: "Add transaction" }),
  );
  expect(screen.getAllByRole("alert")).toHaveLength(2);
  fireEvent.change(within(dialog).getByRole("textbox", { name: /Merchant/ }), {
    target: { value: "Demo market" },
  });
  fireEvent.change(within(dialog).getByRole("textbox", { name: /Amount/ }), {
    target: { value: "500" },
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Add transaction" }),
  );
  expect(
    screen.getByText("₹51,000", { selector: ".metric-value" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("₹34,000", { selector: ".metric-value" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("₹12,000", { selector: ".metric-value" }),
  ).toBeInTheDocument();
  expect(screen.getByText("₹6,000 remaining")).toBeInTheDocument();
  const updated = store.getState().financial.data;
  expect(summarizeAccount(bank, updated.transactions).position).toBe(
    start - 50000,
  );
  expect(screen.getByText("Demo market")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Transaction added");
  const row = updated.transactions.at(-1)!;
  const restored = createAppStore();
  expect(restored.getState().financial.data.transactions.at(-1)).toEqual(row);
  restored.dispatch(execute({ kind: "delete-transactions", ids: [row.id] }));
  expect(
    summarizeAccount(bank, restored.getState().financial.data.transactions)
      .position,
  ).toBe(start);
});
