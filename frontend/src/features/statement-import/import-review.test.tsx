import { fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { createAppStore } from "@/app/store";
import { createDemoDataset } from "@/features/financial/seed";
import {
  classify,
  duplicateStatus,
  makeReview,
  rowIssue,
} from "./import-review";
import {
  makeFixture,
  validateFileMetadata,
  type StatementSpec,
} from "./statement-fixtures";
import { ImportWizard } from "./import-wizard";
import { ReviewTable } from "./review-table";

const spec: StatementSpec = {
  institution: "SBI",
  accountId: "salary",
  period: "2026-11",
  type: "bank",
  fixture: "everyday",
};
beforeEach(() => localStorage.clear());

it("requires explicit permission to replace a reviewed category during bulk assignment", () => {
  const data = createDemoDataset();
  const extraction = makeFixture(spec);
  if (extraction.state !== "completed")
    throw Error("Expected completed fixture");
  const review = makeReview(extraction, spec, data);
  const row = {
    ...review.rows[0],
    classStatus: "Reviewed" as const,
    selected: true,
  };
  const saved = vi.fn();
  const store = createAppStore();
  render(
    <Provider store={store}>
      <ReviewTable rows={[row]} context={review.context} onChange={saved} />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Assign category" }));
  const dialog = screen.getByRole("dialog", {
    name: "Bulk category assignment",
  });
  fireEvent.change(within(dialog).getByRole("combobox", { name: "Category" }), {
    target: { value: "category-shopping" },
  });
  const apply = within(dialog).getByRole("button", {
    name: "Apply assignment",
  });
  expect(apply).toBeDisabled();
  fireEvent.click(
    within(dialog).getByLabelText("Replace explicitly reviewed categories"),
  );
  fireEvent.click(apply);
  expect(saved).toHaveBeenCalledWith([
    expect.objectContaining({
      categoryId: "category-shopping",
      rememberMerchant: false,
    }),
  ]);
});

it("uses deterministic priority and ignores archived or incompatible rule targets", () => {
  const data = createDemoDataset();
  const extract = makeFixture(spec);
  if (extract.state !== "completed") throw Error("Expected completed fixture");
  const row = extract.rows[0];
  expect(classify(row, "salary", data)).toMatchObject({
    type: "expense",
    subcategoryId: "category-food-groceries-2",
    classStatus: "Matched rule",
  });
  data.merchantRules.push({
    id: "higher-test",
    match: "Swiggy",
    mode: "exact",
    categoryId: "category-others",
    priority: 40,
    accountId: "salary",
    active: true,
    direction: "debit",
  });
  expect(classify(row, "salary", data).categoryId).toBe("category-others");
  expect(classify(row, "cash", data).categoryId).toBe(
    "category-food-groceries",
  );
  data.categories.find(({ id }) => id === "category-food-groceries")!.archived =
    true;
  expect(classify(row, "cash", data)).toMatchObject({
    type: "",
    classStatus: "Needs review",
  });
  expect(
    classify(
      { ...row, direction: "credit", description: "PERSONAL REFUND" },
      "salary",
      data,
    ).type,
  ).toBe("");
});

it("keeps identical source attributes reviewable when source rows differ", () => {
  const data = createDemoDataset();
  const mixed = { ...spec, fixture: "mixed" as const };
  const extract = makeFixture(mixed);
  if (extract.state !== "completed") throw Error("Expected completed fixture");
  const review = makeReview(extract, mixed, data);
  const parked = review.rows.filter(
    ({ merchant }) => merchant === "Parking ticket",
  );
  expect(
    duplicateStatus(parked[0], review.context, data, review.rows).status,
  ).toBe("Possible");
  expect(parked.every(({ selected }) => !selected)).toBe(true);
  expect(
    duplicateStatus(parked[0], review.context, data, [
      parked[0],
      { ...parked[0] },
    ]).status,
  ).toBe("Confirmed");
  expect(
    rowIssue(
      {
        ...parked[0],
        type: "transfer",
        classStatus: "Reviewed",
        counterpartId: "salary",
      },
      data,
    ),
  ).toMatch(/different/);
});

it("reviews three extracted fixtures without touching the ledger before confirmation", async () => {
  const store = createAppStore();
  const commit = vi.fn(store.commitStatementImport);
  const router = createMemoryRouter([
    {
      path: "/",
      element: (
        <ImportWizard
          commit={commit}
          extractor={{ extract: async (request) => makeFixture(request) }}
        />
      ),
    },
  ]);
  render(
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>,
  );
  expect(screen.getByText("Demo Mode")).toBeInTheDocument();
  expect(validateFileMetadata({ name: "fiction.txt", size: 100 })).toMatch(
    /Unsupported/,
  );
  const original = store.getState().financial.data.transactions.length;
  const originalRules = store.getState().financial.data.merchantRules.length;
  fireEvent.click(screen.getByRole("button", { name: "Use demo statement" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Continue to classification" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Review transactions" }));
  expect(screen.getByRole("table")).toHaveTextContent("Swiggy");
  const swiggy = within(screen.getByRole("table"))
    .getByText("Swiggy")
    .closest("tr")!;
  fireEvent.click(within(swiggy).getByRole("button", { name: "Edit" }));
  const correction = within(
    screen.getByRole("dialog", { name: "Review Swiggy" }),
  );
  fireEvent.change(correction.getByLabelText("Merchant"), {
    target: { value: "Dinner delivery" },
  });
  fireEvent.click(
    correction.getByLabelText(
      "Always categorize matching transactions this way",
    ),
  );
  fireEvent.submit(
    correction
      .getByRole("button", { name: "Save correction" })
      .closest("form")!,
  );
  expect(store.getState().financial.data.merchantRules).toHaveLength(
    originalRules,
  );
  fireEvent.click(screen.getByRole("button", { name: "Review confirmation" }));
  expect(
    screen.getByRole("heading", { name: "Confirm ledger import" }),
  ).toBeInTheDocument();
  expect(store.getState().financial.data.transactions).toHaveLength(original);
  fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
  expect(commit).toHaveBeenCalledTimes(1);
  expect(store.getState().financial.data.merchantRules).toContainEqual(
    expect.objectContaining({
      match: "swiggy",
      mode: "exact",
      accountId: "salary",
    }),
  );
  expect(store.getState().financial.data.transactions.length).toBeGreaterThan(
    original,
  );
  expect(
    screen.getByRole("heading", { name: "Import complete" }),
  ).toBeInTheDocument();
});
