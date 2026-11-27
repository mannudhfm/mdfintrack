import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it } from "vitest";
import { createAppStore } from "@/app/store";
import { CategoriesPage } from "@/features/categories/categories-page";
import { AccountsPage } from "@/features/accounts/accounts-page";

beforeEach(() => localStorage.clear());

it("creates a category with a subcategory and archives it without deleting it", async () => {
  const user = userEvent.setup(),
    store = createAppStore();
  render(
    <Provider store={store}>
      <MemoryRouter>
        <CategoriesPage />
      </MemoryRouter>
    </Provider>,
  );
  await user.click(screen.getByRole("button", { name: "Add category" }));
  await user.type(screen.getByLabelText("Category name"), "Weekend hobbies");
  await user.click(screen.getByRole("button", { name: "Add subcategory" }));
  await user.type(screen.getByLabelText("Subcategory 1"), "Ceramics");
  await user.click(screen.getByRole("button", { name: "Save category" }));
  const card = screen
    .getByRole("heading", { name: "Weekend hobbies" })
    .closest("article")!;
  await user.click(within(card).getByRole("button", { name: "Archive" }));
  await user.click(screen.getByRole("button", { name: "Archive category" }));
  expect(store.getState().financial.data.categories.at(-1)).toMatchObject({
    name: "Weekend hobbies",
    archived: true,
    subcategories: [{ name: "Ceramics" }],
  });
});

it("creates a cash account and shows its opening balance in details", async () => {
  const user = userEvent.setup(),
    store = createAppStore();
  render(
    <Provider store={store}>
      <MemoryRouter>
        <AccountsPage />
      </MemoryRouter>
    </Provider>,
  );
  await user.click(screen.getByRole("button", { name: "Add account" }));
  await user.type(screen.getByLabelText("Account name"), "Travel cash");
  await user.selectOptions(screen.getByLabelText("Account type"), "cash");
  await user.clear(screen.getByLabelText("Opening balance", { exact: true }));
  await user.type(
    screen.getByLabelText("Opening balance", { exact: true }),
    "1234.50",
  );
  await user.click(screen.getByRole("button", { name: "Save account" }));
  const card = screen
    .getByRole("heading", { name: "Travel cash" })
    .closest("article")!;
  expect(within(card).getByText("₹1,234.50")).toBeInTheDocument();
  await user.click(within(card).getByRole("button", { name: "Details" }));
  expect(screen.getByRole("dialog", { name: "Travel cash" })).toHaveTextContent(
    "Opening balance",
  );
  expect(store.getState().financial.data.accounts.at(-1)).toMatchObject({
    openingBalance: 123450,
  });
});
