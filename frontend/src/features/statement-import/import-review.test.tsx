import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { Provider } from "react-redux";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { WorkspaceData } from "@/app/workspace-context";
import { dayLabel } from "@/utils/format";
import { createAppStore } from "@/app/store";
import { createDemoDataset } from "@/features/financial/seed";
import {
  classify,
  duplicateStatus,
  makeReview,
  rowIssue,
  type ReviewRow,
} from "./import-review";
import {
  makeFixture,
  validateFileMetadata,
  type StatementSpec,
} from "./statement-fixtures";
import { normalizeMerchant } from "./merchant-normalization";
import { destinationMismatch } from "./destination-account";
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

it("explains a PDF row before the chosen account's opening balance date", () => {
  const data = createDemoDataset();
  const account = data.accounts.find(({ id }) => id === spec.accountId)!;
  Object.assign(account, {
    name: "Fictional savings",
    lastFour: "3456",
    openingDate: "2026-12-18",
  });
  const extraction = makeFixture(spec);
  if (extraction.state !== "completed") throw Error("Fixture incomplete");
  const { context, rows } = makeReview(extraction, spec, data);
  const row: ReviewRow = {
    ...rows[0]!,
    rowId: "page-1-line-99-text",
    merchant: "Fictional cafe",
    description: "Fictional cafe receipt",
    reference: "fictional-receipt-99",
    date: "2026-11-30",
    classStatus: "Reviewed",
    selected: false,
  };
  expect(rowIssue(row, data)).toContain(dayLabel(account.openingDate));
  expect(rowIssue({ ...row, date: account.openingDate }, data)).toBe("");
  const changeRows = vi.fn();
  const changeDestination = vi.fn();
  render(
    <Provider store={createAppStore(null)}>
      <WorkspaceData.Provider
        value={{ dataset: data, revision: 1, ledger: "include" }}
      >
        <ReviewTable
          rows={[row]}
          context={{ ...context, previewId: "pdf-preview" }}
          onChange={changeRows}
          onChangeDestination={changeDestination}
        />
      </WorkspaceData.Provider>
    </Provider>,
  );
  const table = within(screen.getByRole("table"));
  fireEvent.click(table.getByRole("button", { name: "Edit" }));
  const dialog = within(
    screen.getByRole("dialog", { name: "Review Fictional cafe" }),
  );
  expect(
    dialog.queryByRole("combobox", { name: "Posting account" }),
  ).toBeNull();
  expect(dialog.getByRole("definition")).toHaveTextContent(
    "Fictional savings (ending 3456)",
  );
  expect(dialog.getByRole("alert")).toHaveTextContent(
    "Fictional savings (ending 3456)",
  );
  expect(dialog.getByRole("alert")).toHaveTextContent(
    dayLabel(account.openingDate),
  );
  expect(dialog.getByRole("alert")).toHaveTextContent(dayLabel(row.date));
  fireEvent.click(dialog.getByRole("button", { name: "Save correction" }));
  expect(changeRows).not.toHaveBeenCalled();
  fireEvent.click(
    dialog.getByRole("button", { name: "Change PDF destination" }),
  );
  expect(changeDestination).toHaveBeenCalledOnce();
});

it("uses only bank identity and explicitly identified account suffixes to warn", () => {
  const pdf = {
    parser: "fixture",
    institutionHint: "ICICI",
    accountLastFour: "3456",
    pages: 5,
    omittedPages: [],
    ocrPages: [],
  };
  expect(
    destinationMismatch(pdf, {
      name: "Savings",
      institution: "State Bank of India",
      lastFour: "5678",
    }),
  ).toMatch(/ICICI.*SBI.*3456.*5678/);
  expect(
    destinationMismatch(pdf, {
      name: "Primary",
      institution: "ICICI Bank",
      lastFour: "3456",
    }),
  ).toBe("");
  expect(
    destinationMismatch(pdf, {
      name: "Primary",
      institution: "",
      lastFour: "",
    }),
  ).toBe("");
});

it("normalizes repeated UPI headings before matching without trimming the source", () => {
  const narration =
    "R EXAMPLE UPI/R EXAMPLE/XX99@fixture/Payment fr/EXAMPLE BANK/123456789012";
  expect(normalizeMerchant(narration)).toMatchObject({
    name: "R Example",
    key: "r example",
    channel: "UPI",
    personalAddress: true,
  });
  const initial = {
    rowId: "fictional-source",
    date: "2026-11-26",
    direction: "debit" as const,
    merchant: narration.slice(0, 80),
    description: narration,
    amount: 123_456,
    reference: "EXAMPLE",
    source: { page: 1, line: 1, method: "text" as const },
  };
  expect(classify(initial, "salary", createDemoDataset())).toMatchObject({
    description: narration,
    merchant: "R Example",
    sourceMerchant: initial.merchant,
    reference: "EXAMPLE",
    type: "expense",
    selected: false,
  });
});

it("categorizes inline and applies a category only to compatible matching merchants", () => {
  const extraction = makeFixture(spec);
  if (extraction.state !== "completed") throw Error("Fixture incomplete");
  const review = makeReview(extraction, spec, createDemoDataset());
  const first = { ...review.rows[0]!, selected: false };
  const second = {
    ...first,
    rowId: "similar",
    amount: first.amount + 1,
    reference: "second-ref",
  };
  function Fixture() {
    const [rows, setRows] = useState([first, second]);
    return (
      <ReviewTable rows={rows} context={review.context} onChange={setRows} />
    );
  }
  const { container } = render(
    <Provider store={createAppStore()}>
      <Fixture />
    </Provider>,
  );
  const table = within(container.querySelector("table")!);
  const [original, similar] = table.getAllByRole("row").slice(1);
  fireEvent.change(
    within(original!).getByRole("combobox", { name: /^Category for/ }),
    {
      target: { value: "category-shopping" },
    },
  );
  fireEvent.click(
    within(original!).getByRole("button", {
      name: "Apply to matching merchants",
    }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Bulk category assignment",
  });
  expect(
    within(dialog).getByText("1 matching transactions will change."),
  ).toBeVisible();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Apply assignment" }),
  );
  expect(
    within(similar!).getByRole("combobox", { name: /^Category for/ }),
  ).toHaveValue("category-shopping");
  expect(within(similar!).getByRole("checkbox")).not.toBeChecked();
  fireEvent.change(
    within(original!).getByRole("combobox", { name: /^Transaction type for/ }),
    {
      target: { value: "transfer" },
    },
  );
  expect(
    within(original!).queryByRole("combobox", { name: /^Category for/ }),
  ).toBeNull();
  expect(within(original!).getByRole("checkbox")).toBeDisabled();
});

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

it("keeps selections from other pages when filtering, changing page size, and clearing the search", () => {
  const data = createDemoDataset();
  const extraction = makeFixture(spec);
  if (extraction.state !== "completed")
    throw Error("Expected completed fixture");
  const review = makeReview(extraction, spec, data);
  const initial: ReviewRow[] = Array.from({ length: 12 }, (_, index) => ({
    ...review.rows[0]!,
    rowId: "test-candidate-" + index,
    merchant: "Synthetic row " + index,
    description: "Synthetic row " + index,
    date: "2026-11-01",
    amount: 101 + index,
    reference: "test-ref-" + index,
    selected: false,
  }));
  function Fixture() {
    const [rows, setRows] = useState(initial);
    return (
      <ReviewTable rows={rows} context={review.context} onChange={setRows} />
    );
  }
  const { container } = render(
    <Provider store={createAppStore()}>
      <Fixture />
    </Provider>,
  );
  const table = within(container.querySelector("table")!);
  fireEvent.click(
    table.getByRole("checkbox", {
      name: "Select Synthetic row 0 test-candidate-0",
    }),
  );
  fireEvent.change(screen.getByLabelText("Rows per page"), {
    target: { value: "5" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  fireEvent.click(
    table.getByRole("checkbox", {
      name: "Select Synthetic row 5 test-candidate-5",
    }),
  );
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search statement rows" }),
    { target: { value: "test-ref-11" } },
  );
  expect(
    screen.getByText(
      "1 of 12 normalized rows match these filters · 2 selected across all pages",
    ),
  ).toBeVisible();
  fireEvent.change(screen.getByRole("combobox", { name: "Rows per page" }), {
    target: { value: "25" },
  });
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search statement rows" }),
    { target: { value: "" } },
  );
  expect(
    table.getByRole("checkbox", {
      name: "Select Synthetic row 0 test-candidate-0",
    }),
  ).toBeChecked();
  expect(
    table.getByRole("checkbox", {
      name: "Select Synthetic row 5 test-candidate-5",
    }),
  ).toBeChecked();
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
  expect(
    screen.getByRole("link", { name: "Sign in to extract a statement" }),
  ).toHaveAttribute("href", "/login");
  fireEvent.change(screen.getByLabelText("Select demo file"), {
    target: { files: [new File(["fictional source rows"], "example.csv")] },
  });
  expect(screen.getByText(/metadata accepted/i)).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /simulate selected file/i }),
  ).not.toBeInTheDocument();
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
