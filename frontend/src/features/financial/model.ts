import { z } from "zod";

export const transactionTypes = [
  "expense",
  "income",
  "transfer",
  "refund",
] as const;
export const accountTypes = [
  "bank",
  "savings",
  "cash",
  "credit",
  "wallet",
  "other",
] as const;
export const paymentMethods = [
  "UPI",
  "Cash",
  "Debit card",
  "Credit card",
  "Bank transfer",
  "Other",
] as const;
export const iconNames = [
  "wallet",
  "home",
  "food",
  "car",
  "heart",
  "shopping",
  "bank",
  "savings",
  "card",
  "cash",
  "tag",
] as const;
export const palette = [
  "#a48bfc",
  "#65e0bb",
  "#74a6fa",
  "#f1b775",
  "#f58cae",
  "#8ad1e9",
  "#d8a2fa",
  "#9699af",
] as const;
export const categoryTypes = ["expense", "income"] as const;
export const classifications = ["essential", "non-essential"] as const;
export const monthSchema = z
  .string()
  .regex(/^(19\d\d|[2-9]\d{3})-(0[1-9]|1[0-2])$/);
export const dateSchema = z.iso
  .date()
  .refine(
    (day) => monthSchema.safeParse(day.slice(0, 7)).success,
    "Choose a valid date",
  );
export const MAX_MONEY = 999_999_999_999;
export const moneySchema = z.number().int().min(-MAX_MONEY).max(MAX_MONEY);
const positiveMoney = moneySchema.min(1);
const id = z.string().min(1).max(160);
const name = z.string().trim().min(1).max(80);
const text = z.string().max(500);
const color = z.string().regex(/^#[\da-f]{6}$/i);
const icon = z.enum(iconNames);
const base = { id, name, archived: z.boolean() };
export const subcategorySchema = z.object(base);
export const categorySchema = z.object({
  ...base,
  type: z.enum(categoryTypes),
  description: text,
  color,
  icon,
  subcategories: z.array(subcategorySchema),
});
export const accountSchema = z.object({
  ...base,
  type: z.enum(accountTypes),
  institution: z.string().max(80),
  openingBalance: moneySchema,
  openingDate: dateSchema,
  lastFour: z.string().regex(/^(\d{4})?$/),
  color,
  icon,
  notes: text,
  creditLimit: positiveMoney.optional(),
  billingDay: z.number().int().min(1).max(31).optional(),
  dueDay: z.number().int().min(1).max(31).optional(),
});
const movement = {
  id,
  amountInPaise: positiveMoney,
  date: dateSchema,
  accountId: id,
  merchant: name,
  description: text,
  notes: text,
  paymentMethod: z.enum(paymentMethods),
  source: z.enum(["demo", "manual", "statement"]),
  externalId: id.optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};
export const transactionSchema = z.discriminatedUnion("type", [
  z.object({
    ...movement,
    type: z.literal("expense"),
    categoryId: id,
    subcategoryId: id.optional(),
    expenseClassification: z.enum(classifications),
    eventId: id.optional(),
  }),
  z.object({
    ...movement,
    type: z.literal("income"),
    categoryId: id,
    subcategoryId: id.optional(),
  }),
  z.object({
    ...movement,
    type: z.literal("transfer"),
    destinationAccountId: id,
  }),
  z.object({
    ...movement,
    type: z.literal("refund"),
    originalTransactionId: id,
  }),
]);
export const datasetSchema = z.object({
  transactions: z.array(transactionSchema),
  accounts: z.array(accountSchema),
  categories: z.array(categorySchema),
});
export type Dataset = z.infer<typeof datasetSchema>;
export type Transaction = z.infer<typeof transactionSchema>;
export type TransactionType = Transaction["type"];
export type TransactionSource = Transaction["source"];
export type Expense = Extract<Transaction, { type: "expense" }>;
export type Account = z.infer<typeof accountSchema>;
export type AccountType = Account["type"];
export type Category = z.infer<typeof categorySchema>;
export type Subcategory = z.infer<typeof subcategorySchema>;
export type PaymentMethod = Transaction["paymentMethod"];
export type DateRange = { from: string; to: string };
export type ExpenseScope = "all" | "regular" | "event";
export type TransactionFilters = {
  search: string;
  month: string;
  from: string;
  to: string;
  type: string;
  category: string;
  subcategory: string;
  account: string;
  payment: string;
  scope: ExpenseScope;
  min: string;
  max: string;
};
export type FinancialSummary = {
  income: number;
  regular: number;
  event: number;
  expenses: number;
  surplus: number;
};
export const UNCATEGORIZED = "category-others";
export const EVENT_ID = "family-celebration";
export const eventNames: Record<string, string> = {
  [EVENT_ID]: "Family Celebration",
};
export const accountLabels: Record<AccountType, string> = {
  bank: "Bank account",
  savings: "Savings account",
  cash: "Cash",
  credit: "Credit card",
  wallet: "Digital wallet",
  other: "Other account",
};
export const transactionLabels: Record<TransactionType, string> = {
  expense: "Expense",
  income: "Income",
  transfer: "Transfer",
  refund: "Refund",
};

export function rupeesToPaise(input: string, signed = false): number | null {
  const value = input.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(value) || (!signed && value.startsWith("-")))
    return null;
  const [whole, decimals = ""] = value.replace(/^-/, "").split(".");
  const amount = Number(whole) * 100 + Number(decimals.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount) || amount > MAX_MONEY) return null;
  return value.startsWith("-") ? -amount : amount;
}
