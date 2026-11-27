import { addDays, parseISO } from "date-fns";
import { dateOnly } from "@/features/financial/calculations";
import type { Dataset } from "@/features/financial/model";
import {
  budgetOverview,
  listOccurrences,
  loanObligations,
  reservedSavings,
} from "@/features/financial/planning-calculations";

export function getReminders(data: Dataset, today: string, month: string) {
  const preference = data.planning.preferences.reminders;
  const days = (offset: number) => dateOnly(addDays(parseISO(today), offset));
  const budget = budgetOverview(data, month);
  const notices: { text: string; path: string; id: string }[] = [];
  if (
    preference.budgets &&
    budget.budget &&
    budget.actual * 100 >= budget.budget.amount * budget.budget.warning
  )
    notices.push({
      id: "budget",
      text:
        budget.actual > budget.budget.amount
          ? "The regular budget is over its limit."
          : "Regular spending reached its budget warning threshold.",
      path: "/budgets",
    });
  if (preference.recurring || preference.overdue) {
    for (const { occurrence, item, status } of listOccurrences(
      data,
      { from: days(-90), to: days(365) },
      today,
    )) {
      if (
        (status === "Overdue" && preference.overdue) ||
        ((status === "Due" || status === "Upcoming") &&
          preference.recurring &&
          occurrence.due <= days(item.reminderDays))
      )
        notices.push({
          id: occurrence.id,
          text: item.name + " · " + status,
          path: "/recurring",
        });
    }
  }
  if (preference.emi || preference.overdue) {
    for (const { loan, date, status } of loanObligations(
      data,
      { from: days(-90), to: days(14) },
      today,
    )) {
      if (status === "Overdue" ? preference.overdue : preference.emi)
        notices.push({
          id: loan.id + date,
          text: loan.name + " EMI · " + status,
          path: "/loans/" + loan.id,
        });
    }
  }
  if (preference.goals) {
    for (const goal of data.planning.goals) {
      if (
        goal.status === "Active" &&
        goal.target <= days(30) &&
        reservedSavings(data, { goalId: goal.id, through: today }) < goal.amount
      )
        notices.push({
          id: goal.id,
          text: goal.name + " still needs funding.",
          path: "/goals",
        });
    }
  }
  return notices;
}
