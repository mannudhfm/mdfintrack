import { newFinancialId } from "./helpers.js";
import type {
  Dataset,
  SavingsAllocation,
  Transaction,
} from "../financial/model.js";
import {
  availableSavings,
  reservedSavings,
} from "../financial/planning-calculations.js";
import { isAsset } from "../financial/planning-integrity.js";
import { applyFinancialCommand } from "../financial/domain-commands.js";

export function allocateSavings(
  data: Dataset,
  allocation: SavingsAllocation,
  counterpart?: string,
): string | { data: Dataset; message: string } {
  const goal = data.planning.goals.find(({ id }) => id === allocation.goalId);
  const account = data.accounts.find(({ id }) => id === allocation.accountId);
  if (
    !goal ||
    goal.status === "Archived" ||
    !isAsset(account) ||
    account.archived
  )
    return "Choose an eligible goal and active asset account.";
  if (allocation.date < goal.start || allocation.date < account.openingDate)
    return "Choose a date on or after the goal and account start dates.";
  if (allocation.kind === "reserve" && goal.status !== "Active")
    return "Activate this goal before allocating funds.";
  if (
    allocation.kind === "release" &&
    allocation.amount >
      reservedSavings(data, {
        goalId: goal.id,
        accountId: account.id,
        through: allocation.date,
      })
  )
    return "The release exceeds the reserved amount in this account.";
  let next = data;
  let saved = allocation;
  if (counterpart) {
    const other = data.accounts.find(({ id }) => id === counterpart);
    if (!isAsset(other) || other.archived || other.id === account.id)
      return "Choose two different asset accounts.";
    const source = allocation.kind === "reserve" ? other : account;
    const destination = source === other ? account : other;
    const available =
      availableSavings(data, source.id, allocation.date) +
      (allocation.kind === "release" ? allocation.amount : 0);
    if (available < allocation.amount)
      return "The source account has insufficient available funds.";
    const timestamp = new Date().toISOString();
    const transfer: Transaction = {
      id: newFinancialId(),
      type: "transfer",
      source: "manual",
      accountId: source.id,
      destinationAccountId: destination.id,
      amountInPaise: allocation.amount,
      date: allocation.date,
      merchant: goal.name,
      description: "Savings goal transfer",
      notes: allocation.notes,
      paymentMethod: "Bank transfer",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const result = applyFinancialCommand(data, {
      kind: "save-transaction",
      row: transfer,
    });
    if (typeof result === "string") return result;
    next = result.data;
    saved = { ...allocation, transferId: transfer.id };
  }
  if (
    saved.kind === "reserve" &&
    Math.min(
      availableSavings(next, account.id, saved.date),
      availableSavings(next, account.id),
    ) < saved.amount
  )
    return "This amount exceeds the account’s unallocated funds.";
  if (
    saved.transferId &&
    next.planning.savings.some(
      ({ transferId }) => transferId === saved.transferId,
    )
  )
    return "This transfer is already linked to a goal.";
  return {
    data: {
      ...next,
      planning: {
        ...next.planning,
        savings: [...next.planning.savings, saved],
      },
    },
    message:
      saved.kind === "release"
        ? "Funds released."
        : "Savings allocation recorded.",
  };
}
