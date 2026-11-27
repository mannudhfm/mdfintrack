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
  eventSchema,
  allocationSchema,
  vendorSchema,
  contributionSchema,
  merchantRuleSchema,
  CONTRIBUTION_CATEGORY,
  type EventRecord,
  type EventAllocation,
  type EventVendor,
  type EventContribution,
  type MerchantRule,
  type Account,
  type Category,
  type Dataset,
  type Transaction,
} from "./model";
import { createDemoDataset } from "./seed";
import { loanLinkFor } from "./planning-integrity";
import { acceptsNewEventEntries, eventFinancials } from "./event-calculations";

export type FinancialCommand =
  | { kind: "save-transaction"; row: Transaction }
  | { kind: "delete-transactions"; ids: string[] }
  | { kind: "assign-category"; ids: string[]; categoryId: string }
  | { kind: "save-category"; category: Category }
  | { kind: "save-account"; account: Account }
  | { kind: "save-event"; event: EventRecord; allowOverrun?: boolean }
  | {
      kind: "save-allocation";
      allocation: EventAllocation;
      allowOverrun?: boolean;
    }
  | { kind: "save-vendor"; vendor: EventVendor }
  | { kind: "save-contribution"; contribution: EventContribution }
  | {
      kind: "assign-event";
      transactionId: string;
      eventId?: string;
      detachLinks?: boolean;
      updatedAt: string;
    }
  | { kind: "save-rule"; rule: MerchantRule }
  | { kind: "delete-rule"; id: string };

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
      if (existing && loanLinkFor(data, existing))
        return "Edit linked loan entries from Loans & Debts.";
      if (!existing && row.source === "statement_import")
        return "Statement transactions must be confirmed as a batch.";
      if ((row.type === "expense" || row.type === "income") && row.eventId) {
        const previous =
          existing?.type === "expense" || existing?.type === "income"
            ? existing
            : undefined;
        const event = data.events.find(({ id }) => id === row.eventId);
        if (
          !event ||
          (previous?.eventId !== row.eventId && !acceptsNewEventEntries(event))
        )
          return "Choose an event that accepts new entries.";
        if (row.type === "expense") {
          const old = previous?.type === "expense" ? previous : undefined;
          if (
            row.vendorId &&
            old?.vendorId !== row.vendorId &&
            data.vendors.find(({ id }) => id === row.vendorId)?.cancelled
          )
            return "This vendor commitment is cancelled.";
          if (
            row.allocationId &&
            old?.allocationId !== row.allocationId &&
            data.allocations.find(({ id }) => id === row.allocationId)?.archived
          )
            return "Choose an active allocation.";
        } else if (
          row.contributionId &&
          (previous?.type !== "income" ||
            previous.contributionId !== row.contributionId) &&
          data.contributions.find(({ id }) => id === row.contributionId)
            ?.cancelled
        )
          return "This contribution is cancelled.";
      }
      if (
        existing?.type === "income" &&
        existing.contributionId &&
        (row.type !== "income" ||
          existing.contributionId !== row.contributionId)
      )
        return "Keep the receipt linked to its contribution.";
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
            statement: existing.statement,
            editRevision: (existing.editRevision ?? 0) + 1,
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
      if (
        data.transactions.some(
          (row) => ids.has(row.id) && loanLinkFor(data, row),
        )
      )
        return "Reverse or edit linked payments from Loans & Debts.";
      next = {
        ...data,
        transactions: data.transactions.filter(({ id }) => !ids.has(id)),
        planning: {
          ...data.planning,
          occurrences: data.planning.occurrences.map((row) =>
            row.transactionId && ids.has(row.transactionId)
              ? { ...row, transactionId: undefined }
              : row,
          ),
        },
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
        selected.some(
          (row) => row.type !== category.type || loanLinkFor(data, row),
        )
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
                editRevision: (row.editRevision ?? 0) + 1,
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
      if (account.type === "loan" || previous?.type === "loan")
        return "Manage loan liability accounts from Loans & Debts.";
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
    case "save-event": {
      const parsed = eventSchema.safeParse(command.event);
      if (!parsed.success)
        return "Enter a valid event name, dates, and budget.";
      const event = parsed.data;
      const existing = data.events.find(({ id }) => id === event.id);
      const allocated = data.allocations
        .filter((item) => item.eventId === event.id && !item.archived)
        .reduce((sum, item) => sum + item.amount, 0);
      if (
        !command.allowOverrun &&
        existing?.budget !== event.budget &&
        event.budget !== null &&
        event.budget <
          Math.max(allocated, eventFinancials(data, event.id).netSpent)
      )
        return "Confirm the budget overrun before saving.";
      next = { ...data, events: replace(data.events, event) };
      message = existing
        ? event.archived && !existing.archived
          ? "Event archived."
          : "Event updated."
        : "Event created.";
      break;
    }
    case "save-allocation": {
      const parsed = allocationSchema.safeParse(command.allocation);
      if (!parsed.success) return "Enter a valid allocation label and amount.";
      const allocation = parsed.data;
      const previous = data.allocations.find(({ id }) => id === allocation.id);
      const event = data.events.find(({ id }) => id === allocation.eventId);
      if (!event || (previous && previous.eventId !== allocation.eventId))
        return "An allocation must remain with its event.";
      const allocations = replace(data.allocations, allocation);
      const total = allocations
        .filter((item) => item.eventId === event.id && !item.archived)
        .reduce((sum, item) => sum + item.amount, 0);
      if (
        !command.allowOverrun &&
        !allocation.archived &&
        (!previous ||
          previous.amount < allocation.amount ||
          previous.archived) &&
        event.budget !== null &&
        total > event.budget
      )
        return "Confirm the budget overrun before saving.";
      next = { ...data, allocations };
      message = allocation.archived
        ? "Allocation removed."
        : "Allocation saved.";
      break;
    }
    case "save-vendor": {
      const parsed = vendorSchema.safeParse(command.vendor);
      if (!parsed.success) return "Enter valid vendor and payment details.";
      const previous = data.vendors.find(({ id }) => id === parsed.data.id);
      if (previous && previous.eventId !== parsed.data.eventId)
        return "A vendor must remain with its event.";
      next = { ...data, vendors: replace(data.vendors, parsed.data) };
      message = "Vendor commitment saved.";
      break;
    }
    case "save-contribution": {
      const parsed = contributionSchema.safeParse(command.contribution);
      if (!parsed.success)
        return "Enter a valid contributor and promised amount.";
      const previous = data.contributions.find(
        ({ id }) => id === parsed.data.id,
      );
      if (previous && previous.eventId !== parsed.data.eventId)
        return "A contribution must remain with its event.";
      next = {
        ...data,
        contributions: replace(data.contributions, parsed.data),
      };
      message = "Contribution promise saved.";
      break;
    }
    case "assign-event": {
      const row = data.transactions.find(
        ({ id }) => id === command.transactionId,
      );
      if (row?.type !== "expense") return "Choose an existing expense.";
      if (row.eventId === command.eventId)
        return "This expense already has that association.";
      if ((row.vendorId || row.allocationId) && !command.detachLinks)
        return "Confirm removal of the existing vendor or allocation link.";
      return applyFinancialCommand(data, {
        kind: "save-transaction",
        row: {
          ...row,
          eventId: command.eventId,
          vendorId: undefined,
          allocationId: undefined,
          updatedAt: command.updatedAt,
        },
      });
    }
    case "save-rule": {
      const parsed = merchantRuleSchema.safeParse(command.rule);
      if (
        !parsed.success ||
        !parsed.data.match.normalize("NFKC").match(/[\p{L}\p{N}]/u)
      )
        return "Enter a valid merchant rule.";
      const category = data.categories.find(
        ({ id }) => id === parsed.data.categoryId,
      );
      const subcategory = category?.subcategories.find(
        ({ id }) => id === parsed.data.subcategoryId,
      );
      if (
        parsed.data.active &&
        (category?.archived ||
          subcategory?.archived ||
          category?.id === CONTRIBUTION_CATEGORY)
      )
        return "Choose an active category available for statement transactions.";
      next = {
        ...data,
        merchantRules: replace(data.merchantRules, parsed.data),
      };
      message = "Merchant rule saved.";
      break;
    }
    case "delete-rule":
      next = {
        ...data,
        merchantRules: data.merchantRules.filter(({ id }) => id !== command.id),
      };
      message = "Merchant rule deleted.";
      break;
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
    },
    storageStatus(state, action: PayloadAction<string | undefined>) {
      state.storageIssue = action.payload;
    },
    dismissNotice(state) {
      state.notice = undefined;
    },
    commitDurable(
      state,
      action: PayloadAction<{ data: Dataset; message: string; month?: string }>,
    ) {
      state.data = action.payload.data;
      state.notice = { message: action.payload.message, error: false };
      state.storageIssue = undefined;
      state.storageBlocked = false;
      state.revision++;
    },
  },
});
export const { execute, storageStatus, dismissNotice, commitDurable } =
  slice.actions;
export const financialReducer = slice.reducer;
