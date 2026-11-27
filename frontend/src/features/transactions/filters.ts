import {
  affectsAccount,
  matchesScope,
  transactionCategory,
} from "@/features/financial/calculations";
import {
  dateSchema,
  monthSchema,
  rupeesToPaise,
  type Transaction,
  type TransactionFilters,
} from "@/features/financial/model";

export const emptyFilters: TransactionFilters = {
  search: "",
  month: "",
  from: "",
  to: "",
  type: "",
  category: "",
  subcategory: "",
  account: "",
  payment: "",
  scope: "all",
  min: "",
  max: "",
};
export type FilterKey = keyof TransactionFilters;
export function readTransactionFilters(
  params: URLSearchParams,
): TransactionFilters {
  const result = { ...emptyFilters };
  for (const key of Object.keys(emptyFilters) as FilterKey[]) {
    const value = params.get(key);
    if (value !== null && key !== "scope") result[key] = value;
  }
  const scope = params.get("scope");
  if (scope === "regular" || scope === "event") result.scope = scope;
  return result;
}

export function filterTransactions(
  rows: Transaction[],
  index: Map<string, Transaction>,
  f: TransactionFilters,
) {
  const min = f.min ? rupeesToPaise(f.min) : null,
    max = f.max ? rupeesToPaise(f.max) : null;
  if (
    (f.min && min === null) ||
    (f.max && max === null) ||
    (min !== null && max !== null && min > max)
  )
    return {
      rows: [],
      issue: "Enter a valid INR amount range with up to two decimal places.",
    };
  if (
    (f.from && !dateSchema.safeParse(f.from).success) ||
    (f.to && !dateSchema.safeParse(f.to).success) ||
    (f.from && f.to && f.from > f.to) ||
    (f.month && !monthSchema.safeParse(f.month).success)
  )
    return {
      rows: [],
      issue: "Enter a valid date range with the start on or before the end.",
    };
  const search = f.search.trim().toLowerCase();
  const customRange = f.from || f.to;
  return {
    rows: rows.filter((row) => {
      const category = transactionCategory(row, index);
      return (
        (!search ||
          [row.merchant, row.description, row.notes].some((text) =>
            text.toLowerCase().includes(search),
          )) &&
        (customRange || !f.month || row.date.startsWith(f.month + "-")) &&
        (!f.from || row.date >= f.from) &&
        (!f.to || row.date <= f.to) &&
        (!f.type || row.type === f.type) &&
        (!f.category || category?.categoryId === f.category) &&
        (!f.subcategory || category?.subcategoryId === f.subcategory) &&
        (!f.account || affectsAccount(row, f.account)) &&
        (!f.payment || row.paymentMethod === f.payment) &&
        matchesScope(row, index, f.scope) &&
        (min === null || row.amountInPaise >= min) &&
        (max === null || row.amountInPaise <= max)
      );
    }),
    issue: "",
  };
}
