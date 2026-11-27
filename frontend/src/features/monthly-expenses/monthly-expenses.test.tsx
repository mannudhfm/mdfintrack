import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it } from "vitest";
import { createAppStore } from "@/app/store";
import { execute } from "@/features/financial/state";
import { MonthlyExpensesPage } from "./monthly-expenses-page";

beforeEach(() => localStorage.clear());
const stat = (label: string) =>
  within(screen.getByRole("heading", { name: label }).closest("section")!);
it("updates monthly totals, scoped spend and category drill-down from the ledger", async () => {
  const store = createAppStore(),
    user = userEvent.setup();
  const row = store
    .getState()
    .financial.data.transactions.find(
      ({ id }) => id === "2026-11-Food & groceries-0",
    )!;
  render(
    <Provider store={store}>
      <MemoryRouter>
        <MonthlyExpensesPage />
      </MemoryRouter>
    </Provider>,
  );
  expect(stat("Overall expenses").getByText("₹50,500")).toBeInTheDocument();
  act(() => {
    store.dispatch(
      execute({
        kind: "save-transaction",
        row: { ...row, id: "food-add", amountInPaise: 50000 },
      }),
    );
  });
  expect(stat("Overall expenses").getByText("₹51,000")).toBeInTheDocument();
  expect(stat("Monthly surplus").getByText("₹34,000")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Food & groceries" }),
  ).toHaveAttribute(
    "href",
    "/transactions?month=2026-11&category=category-food-groceries",
  );
  await user.click(screen.getByRole("button", { name: "Event expenses" }));
  expect(stat("Scoped expenses").getByText("₹12,000")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Previous month" }));
  expect(store.getState().workspace.month).toBe("2026-10");
  expect(stat("Scoped expenses").getByText("₹9,960")).toBeInTheDocument();
});
