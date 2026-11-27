import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it } from "vitest";
import { createAppStore } from "@/app/store";
import { TransactionsPage } from "./transactions-page";
import "./transaction-form";

beforeEach(() => localStorage.clear());
function setup(path = "/transactions") {
  const store = createAppStore();
  const user = userEvent.setup();
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <TransactionsPage />
      </MemoryRouter>
    </Provider>,
  );
  return { store, user };
}
it("searches, edits in place and deletes only after confirmation", async () => {
  const { store, user } = setup("/transactions?month=2026-11");
  fireEvent.change(screen.getByLabelText("Search transactions"), {
    target: { value: "Freelance project" },
  });
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("row")).toHaveLength(2);
  await user.click(
    within(table).getByRole("button", { name: "Freelance project" }),
  );
  await user.click(screen.getByRole("button", { name: "Edit transaction" }));
  const form = await screen.findByRole(
    "dialog",
    { name: "Edit transaction" },
    { timeout: 4_000 },
  );
  const amount = within(form).getByPlaceholderText("0.00");
  fireEvent.change(amount, { target: { value: "5250.50" } });
  await user.click(within(form).getByRole("button", { name: "Save changes" }));
  expect(
    store
      .getState()
      .financial.data.transactions.find(({ id }) => id === "2026-11-freelance"),
  ).toMatchObject({ amountInPaise: 525050, source: "demo" });
  await user.click(
    within(table).getByRole("button", { name: "Freelance project" }),
  );
  await user.click(screen.getByRole("button", { name: "Delete transaction" }));
  expect(
    store
      .getState()
      .financial.data.transactions.some(({ id }) => id === "2026-11-freelance"),
  ).toBe(true);
  await user.click(screen.getByRole("button", { name: "Confirm deletion" }));
  expect(
    store
      .getState()
      .financial.data.transactions.some(({ id }) => id === "2026-11-freelance"),
  ).toBe(false);
  expect(
    screen.getByRole("heading", { name: "No matching transactions" }),
  ).toBeInTheDocument();
});
it("opens a prefilled transfer from an account and switches transaction types", async () => {
  const { store, user } = setup("/transactions?add=transfer&account=salary");
  const form = await screen.findByRole("dialog", { name: "Add transaction" });
  expect(within(form).getByLabelText("Source account")).toHaveValue("salary");
  await user.click(within(form).getByRole("button", { name: "Expense" }));
  expect(within(form).getByLabelText("Expense category")).toBeInTheDocument();
  await user.click(within(form).getByRole("button", { name: "Transfer" }));
  await user.selectOptions(
    within(form).getByLabelText("Destination account"),
    "credit",
  );
  await user.type(within(form).getByPlaceholderText("0.00"), "50.50");
  await user.click(
    within(form).getByRole("button", { name: "Add transaction" }),
  );
  expect(store.getState().financial.data.transactions.at(-1)).toMatchObject({
    type: "transfer",
    accountId: "salary",
    destinationAccountId: "credit",
    amountInPaise: 5050,
    source: "manual",
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
it("blocks deletion of an expense until its linked refund is resolved", async () => {
  const { user } = setup(
    "/transactions?month=2026-11&search=Returnable%20order",
  );
  await user.click(
    within(screen.getByRole("table")).getByRole("button", {
      name: "Amazon · Returnable order",
    }),
  );
  await user.click(screen.getByRole("button", { name: "Delete transaction" }));
  expect(
    screen.getByRole("dialog", { name: "Resolve linked refunds" }),
  ).toHaveTextContent("Amazon refund");
  expect(
    screen.queryByRole("button", { name: "Confirm deletion" }),
  ).not.toBeInTheDocument();
});

it("opens a duplicate without creating an entry and bulk assigns a compatible category", async () => {
  const { store, user } = setup(
    "/transactions?month=2026-11&search=Freelance%20project",
  );
  const count = store.getState().financial.data.transactions.length;
  const table = within(screen.getByRole("table"));
  await user.click(
    table.getByRole("button", { name: "Actions for Freelance project" }),
  );
  await user.click(
    screen.getByRole("menuitem", { name: "Duplicate transaction" }),
  );
  const form = await screen.findByRole("dialog", {
    name: "Duplicate transaction",
  });
  expect(within(form).getByLabelText("Income source")).toHaveValue(
    "Freelance project",
  );
  expect(store.getState().financial.data.transactions).toHaveLength(count);
  await user.click(within(form).getByRole("button", { name: "Cancel" }));
  await user.click(
    table.getByRole("checkbox", { name: "Select all visible transactions" }),
  );
  await user.click(screen.getByRole("button", { name: "Assign category" }));
  await user.selectOptions(
    screen.getByLabelText("New category"),
    "income-bonus",
  );
  await user.click(screen.getByRole("button", { name: "Apply category" }));
  expect(
    store
      .getState()
      .financial.data.transactions.find(({ id }) => id === "2026-11-freelance"),
  ).toMatchObject({ categoryId: "income-bonus" });
});

it("posts a partial refund to the selected receiving account in the refund period", async () => {
  const { store, user } = setup();
  await user.click(screen.getByRole("button", { name: "Add transaction" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "Add transaction" }),
  );
  await user.click(dialog.getByRole("button", { name: "Refund" }));
  await user.selectOptions(
    dialog.getByLabelText("Original expense"),
    "2026-11-event-0",
  );
  await user.selectOptions(
    dialog.getByLabelText("Receiving account"),
    "savings",
  );
  fireEvent.change(dialog.getByLabelText("Transaction date"), {
    target: { value: "2026-12-01" },
  });
  await user.type(dialog.getByPlaceholderText("0.00"), "100.50");
  await user.click(dialog.getByRole("button", { name: "Add transaction" }));
  expect(store.getState().financial.data.transactions.at(-1)).toMatchObject({
    type: "refund",
    originalTransactionId: "2026-11-event-0",
    amountInPaise: 10050,
    accountId: "savings",
    date: "2026-12-01",
  });
});
