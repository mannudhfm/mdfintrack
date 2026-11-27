import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { affectsAccount } from "./calculations";
import {
  accountSchema,
  categorySchema,
  transactionSchema,
  datasetIssue,
} from "./integrity";
import {
  UNCATEGORIZED,
  type Account,
  type Category,
  type Dataset,
  type Transaction,
} from "./model";
import { createDemoDataset } from "./seed";

export type FinancialCommand =
  | { kind: "save-transaction"; row: Transaction }
  | { kind: "delete-transactions"; ids: string[] }
  | { kind: "assign-category"; ids: string[]; categoryId: string }
  | { kind: "save-category"; category: Category }
  | { kind: "save-account"; account: Account }
  | { kind: "reset" };

export type FinancialState = {
  data: Dataset;
  notice?: { message: string; error: boolean };
  storageIssue?: string;
  storageBlocked?: boolean;
  revision: number;
};

function replace<T extends { id: string }>(items: T[], value: T) {
  return items.some(({ id }) => id === value.id)
    ? items.map((item) => (item.id === value.id ? value : item))
    : [...items, value];
}

export function applyFinancialCommand(
  data: Dataset,
  command: FinancialCommand,
): { data: Dataset; message: string } | string {
  let next = data;
  let message: string;
  switch (command.kind) {
    case "save-transaction": {
      const parsed = transactionSchema.safeParse(command.row);
      if (!parsed.success) return "Enter valid transaction details.";
      const row = parsed.data;
      const existing = data.transactions.find(({ id }) => id === row.id);
      if (
        data.accounts.find(({ id }) => id === row.accountId)?.archived &&
        existing?.accountId !== row.accountId
      )
        return "Choose an active account.";
      if (
        row.type === "transfer" &&
        data.accounts.find(({ id }) => id === row.destinationAccountId)
          ?.archived &&
        (existing?.type !== "transfer" ||
          existing.destinationAccountId !== row.destinationAccountId)
      )
        return "Choose an active destination account.";
      if (row.type === "expense" || row.type === "income") {
        const category = data.categories.find(
          ({ id }) => id === row.categoryId,
        );
        const previous =
          existing?.type === "expense" || existing?.type === "income"
            ? existing
            : undefined;
        if (category?.archived && previous?.categoryId !== row.categoryId)
          return "Choose an active category.";
        if (
          category?.subcategories.find(({ id }) => id === row.subcategoryId)
            ?.archived &&
          (previous?.categoryId !== row.categoryId ||
            previous?.subcategoryId !== row.subcategoryId)
        )
          return "Choose an active subcategory.";
      }
      const saved = existing
        ? {
            ...row,
            source: existing.source,
            externalId: existing.externalId,
            createdAt: existing.createdAt,
          }
        : row;
      next = { ...data, transactions: replace(data.transactions, saved) };
      message = existing
        ? "Transaction updated."
        : row.type === "transfer"
          ? "Transfer completed."
          : row.type === "refund"
            ? "Refund recorded."
            : "Transaction added.";
      break;
    }
    case "delete-transactions": {
      const ids = new Set(command.ids);
      if (!ids.size) return "Select at least one transaction.";
      next = {
        ...data,
        transactions: data.transactions.filter(({ id }) => !ids.has(id)),
      };
      if (next.transactions.length === data.transactions.length)
        return "The selected transactions no longer exist.";
      message =
        "Transaction" +
        (data.transactions.length - next.transactions.length === 1 ? "" : "s") +
        " deleted.";
      break;
    }
    case "assign-category": {
      const category = data.categories.find(
        ({ id, archived }) => id === command.categoryId && !archived,
      );
      const ids = new Set(command.ids);
      const selected = data.transactions.filter(({ id }) => ids.has(id));
      if (
        !category ||
        !selected.length ||
        selected.length !== ids.size ||
        selected.some((row) => row.type !== category.type)
      )
        return "Select only income or expense transactions that match the active category type.";
      const updatedAt = new Date().toISOString();
      next = {
        ...data,
        transactions: data.transactions.map((row) =>
          ids.has(row.id) && (row.type === "income" || row.type === "expense")
            ? {
                ...row,
                categoryId: category.id,
                subcategoryId:
                  row.categoryId === category.id
                    ? row.subcategoryId
                    : undefined,
                updatedAt,
              }
            : row,
        ),
      };
      message = "Category assignment updated.";
      break;
    }
    case "save-category": {
      const parsed = categorySchema.safeParse(command.category);
      if (!parsed.success) return "Enter valid category details.";
      const category = parsed.data;
      const previous = data.categories.find(({ id }) => id === category.id);
      if (
        category.id === UNCATEGORIZED &&
        (category.archived || category.type !== "expense")
      )
        return "The system Others category must remain active.";
      if (
        previous &&
        previous.subcategories.some(
          ({ id }) => !category.subcategories.some((sub) => sub.id === id),
        )
      )
        return "Archive existing subcategories to preserve their history.";
      next = { ...data, categories: replace(data.categories, category) };
      message = !previous
        ? "Category created."
        : category.archived && !previous.archived
          ? "Category archived."
          : "Category updated.";
      break;
    }
    case "save-account": {
      const parsed = accountSchema.safeParse(command.account);
      if (!parsed.success) return "Enter valid account details.";
      const account = parsed.data;
      const previous = data.accounts.find(({ id }) => id === account.id);
      const hasHistory = data.transactions.some((row) =>
        affectsAccount(row, account.id),
      );
      if (
        previous &&
        hasHistory &&
        (previous.openingBalance !== account.openingBalance ||
          previous.openingDate !== account.openingDate ||
          previous.type !== account.type)
      )
        return "Opening balance, opening date, and type are fixed once an account has transaction history.";
      if (account.archived && !previous?.archived && hasHistory)
        return "Only unused accounts can be archived.";
      next = { ...data, accounts: replace(data.accounts, account) };
      message = !previous
        ? "Account created."
        : account.archived && !previous.archived
          ? "Account archived."
          : "Account updated.";
      break;
    }
    case "reset":
      return { data: createDemoDataset(), message: "Demo data reset." };
  }
  const issue = datasetIssue(next);
  return issue ?? { data: next, message };
}

const slice = createSlice({
  name: "financial",
  initialState: (): FinancialState => ({
    data: createDemoDataset(),
    revision: 0,
  }),
  reducers: {
    execute(state, action: PayloadAction<FinancialCommand>) {
      const result = applyFinancialCommand(state.data, action.payload);
      if (typeof result === "string") {
        state.notice = { message: result, error: true };
        return;
      }
      state.data = result.data;
      state.notice = { message: result.message, error: false };
      state.revision++;
      if (action.payload.kind === "reset") {
        state.storageBlocked = false;
        state.storageIssue = undefined;
      }
    },
    storageStatus(state, action: PayloadAction<string | undefined>) {
      state.storageIssue = action.payload;
    },
    dismissNotice(state) {
      state.notice = undefined;
    },
  },
});
export const { execute, storageStatus, dismissNotice } = slice.actions;
export const financialReducer = slice.reducer;
