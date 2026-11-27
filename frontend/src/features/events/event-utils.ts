import { inr } from "@/utils/format";
export const formText = (fields: FormData, key: string) =>
  String(fields.get(key) ?? "").trim();
export const budgetAmount = (budget: number | null) =>
  budget === null ? "No budget set" : inr(budget);
export const utilization = (spent: number, budget: number | null) =>
  budget ? Math.round((spent * 100) / budget) + "%" : "—";
