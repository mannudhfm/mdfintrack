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
  "loan",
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
const budgetMoney = moneySchema.min(0);
export const eventTypes = [
  "Wedding",
  "Birthday",
  "Family function",
  "Festival",
  "Trip",
  "Vehicle purchase",
  "House construction",
  "Home renovation",
  "Other",
] as const;
export const eventStatuses = [
  "Planned",
  "In progress",
  "Completed",
  "Cancelled",
] as const;
export const eventSchema = z
  .object({
    ...base,
    type: z.enum(eventTypes),
    status: z.enum(eventStatuses),
    description: text,
    notes: text,
    location: z.string().max(120),
    color,
    icon,
    start: dateSchema,
    end: dateSchema,
    budget: budgetMoney.nullable(),
  })
  .refine(
    (item) => item.end >= item.start,
    "Event end cannot precede its start.",
  );
export const allocationSchema = z.object({
  id,
  eventId: id,
  label: name,
  categoryId: id.optional(),
  subcategoryId: id.optional(),
  amount: budgetMoney,
  archived: z.boolean(),
});
export const vendorSchema = z.object({
  id,
  eventId: id,
  name,
  service: name,
  categoryId: id,
  agreed: budgetMoney,
  contact: z.string().max(120),
  due: dateSchema,
  notes: text,
  cancelled: z.boolean(),
});
export const contributionSchema = z.object({
  id,
  eventId: id,
  name,
  promised: positiveMoney,
  notes: text,
  cancelled: z.boolean(),
});
export const directions = ["debit", "credit"] as const;
export const merchantRuleSchema = z.object({
  id,
  match: name,
  mode: z.enum(["exact", "contains"]),
  direction: z.enum(directions),
  accountId: id.optional(),
  categoryId: id,
  subcategoryId: id.optional(),
  priority: z.number().int().min(0).max(999),
  active: z.boolean(),
});
export const statementTypes = ["bank", "credit"] as const;
export const statementMetadataSchema = z.object({
  batchId: id,
  accountId: id,
  institution: name,
  statementKey: id,
  rowId: id,
  reference: id.optional(),
  description: text,
  originalDate: dateSchema.optional(),
  direction: z.enum(directions),
  fingerprint: z.string().min(1).max(1000),
  importedAt: z.iso.datetime(),
});
export const importBatchSchema = z.object({
  id,
  name,
  statementKey: id,
  institution: name,
  accountId: id,
  period: monthSchema,
  statementType: z.enum(statementTypes),
  importedAt: z.iso.datetime(),
  undoneAt: z.iso.datetime().optional(),
  extracted: z.number().int().nonnegative(),
  skippedDuplicates: z.number().int().nonnegative(),
  receipts: z.array(
    z.object({
      id,
      fingerprint: z.string().min(1).max(1000),
      key: z.string().max(800),
      referenceKey: z.string().max(800).optional(),
      snapshot: z.string().min(1),
    }),
  ),
});
export type EventRecord = z.infer<typeof eventSchema>;
export type EventAllocation = z.infer<typeof allocationSchema>;
export type EventVendor = z.infer<typeof vendorSchema>;
export type EventContribution = z.infer<typeof contributionSchema>;
export type MerchantRule = z.infer<typeof merchantRuleSchema>;
export type ImportBatch = z.infer<typeof importBatchSchema>;
export type StatementMetadata = z.infer<typeof statementMetadataSchema>;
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
  source: z.enum(["demo", "manual", "statement", "statement_import"]),
  externalId: id.optional(),
  statement: statementMetadataSchema.optional(),
  editRevision: z.number().int().nonnegative().optional(),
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
    vendorId: id.optional(),
    allocationId: id.optional(),
  }),
  z.object({
    ...movement,
    type: z.literal("income"),
    categoryId: id,
    subcategoryId: id.optional(),
    eventId: id.optional(),
    contributionId: id.optional(),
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
export const legacyDatasetSchema = z.object({
  transactions: z.array(transactionSchema),
  accounts: z.array(accountSchema),
  categories: z.array(categorySchema),
});
export const versionTwoDatasetSchema = legacyDatasetSchema.extend({
  events: z.array(eventSchema),
  allocations: z.array(allocationSchema),
  vendors: z.array(vendorSchema),
  contributions: z.array(contributionSchema),
  merchantRules: z.array(merchantRuleSchema),
  importBatches: z.array(importBatchSchema),
});
const warningPercent = z.number().int().min(1).max(100);
export const monthlyBudgetSchema = z.object({
  month: monthSchema,
  amount: budgetMoney,
  warning: warningPercent,
});
export const categoryBudgetSchema = z.object({
  id,
  month: monthSchema,
  categoryId: id,
  subcategoryId: id.optional(),
  amount: budgetMoney,
});
export const frequencies = [
  "Weekly",
  "Every two weeks",
  "Monthly",
  "Quarterly",
  "Half-yearly",
  "Yearly",
  "Custom days",
] as const;
export const planStatuses = [
  "Active",
  "Paused",
  "Completed",
  "Archived",
] as const;
export const recurringSchema = z.object({
  id,
  name,
  merchant: name,
  description: text,
  notes: text,
  amount: positiveMoney,
  variable: z.boolean(),
  categoryId: id,
  subcategoryId: id.optional(),
  accountId: id,
  paymentMethod: z.enum(paymentMethods),
  frequency: z.enum(frequencies),
  interval: z.number().int().min(1).max(365),
  start: dateSchema,
  firstDue: dateSchema,
  anchor: dateSchema,
  end: dateSchema.optional(),
  reminderDays: z.number().int().min(0).max(365),
  status: z.enum(planStatuses),
  subscription: z.boolean(),
});
export const occurrenceSchema = z.object({
  id,
  itemId: id,
  scheduled: dateSchema,
  due: dateSchema,
  skipped: z.boolean(),
  transactionId: id.optional(),
});
export const goalTypes = [
  "Emergency fund",
  "Car purchase",
  "Plot purchase",
  "House purchase",
  "Vacation",
  "Wedding",
  "Education",
  "Electronics",
  "Retirement",
  "Custom",
] as const;
export const savingsGoalSchema = z.object({
  id,
  name,
  type: z.enum(goalTypes),
  amount: positiveMoney,
  target: dateSchema,
  start: dateSchema,
  linkedAccountId: id.optional(),
  priority: z.enum(["High", "Normal", "Low"]),
  color,
  icon,
  notes: text,
  status: z.enum(planStatuses),
});
export const savingsAllocationSchema = z.object({
  id,
  goalId: id,
  accountId: id,
  amount: positiveMoney,
  kind: z.enum(["reserve", "release"]),
  transferId: id.optional(),
  date: dateSchema,
  notes: text,
});
export const loanTypes = [
  "Car loan",
  "Home loan",
  "Plot loan",
  "Personal loan",
  "Education loan",
  "Vehicle loan",
  "Other borrowing",
] as const;
export const loanSchema = z.object({
  id,
  name,
  type: z.enum(loanTypes),
  lender: name,
  principal: positiveMoney,
  liabilityId: id,
  annualBps: z.number().int().min(0).max(10000),
  rateType: z.enum(["Fixed", "Variable"]),
  start: dateSchema,
  months: z.number().int().min(1).max(600),
  emi: positiveMoney,
  firstDue: dateSchema,
  accountId: id,
  processingFee: budgetMoney,
  notes: text,
  status: z.enum(["Active", "Closed", "Archived"]),
});
export const loanPaymentSchema = z.object({
  id,
  loanId: id,
  date: dateSchema,
  due: dateSchema.optional(),
  kind: z.enum(["Disbursement", "EMI", "Prepayment", "Fee"]),
  principalId: id.optional(),
  interestId: id.optional(),
  feeId: id.optional(),
  matchedExpense: transactionSchema.optional(),
});
export const reportPeriods = [
  "Current month",
  "Previous month",
  "Last three months",
  "Last six months",
  "Calendar year",
  "Indian financial year",
  "Custom",
] as const;
export const financialPreferencesSchema = z.object({
  currency: z.enum(["Symbol", "Code"]),
  dateFormat: z.enum(["DD MMM YYYY", "DD/MM/YYYY", "YYYY-MM-DD"]),
  yearStart: z.number().int().min(1).max(12),
  defaultAccount: id.optional(),
  pageSize: z.union([z.literal(10), z.literal(20), z.literal(50)]),
  reportPeriod: z.enum(reportPeriods),
  budgetWarning: warningPercent,
  reminders: z.object({
    budgets: z.boolean(),
    recurring: z.boolean(),
    overdue: z.boolean(),
    emi: z.boolean(),
    goals: z.boolean(),
  }),
});
export const planningSchema = z.object({
  budgets: z.array(monthlyBudgetSchema),
  categoryBudgets: z.array(categoryBudgetSchema),
  recurring: z.array(recurringSchema),
  occurrences: z.array(occurrenceSchema),
  goals: z.array(savingsGoalSchema),
  savings: z.array(savingsAllocationSchema),
  loans: z.array(loanSchema),
  loanPayments: z.array(loanPaymentSchema),
  preferences: financialPreferencesSchema,
});
export const datasetSchema = versionTwoDatasetSchema.extend({
  planning: planningSchema,
});
export type Planning = z.infer<typeof planningSchema>;
export type MonthlyBudget = z.infer<typeof monthlyBudgetSchema>;
export type CategoryBudget = z.infer<typeof categoryBudgetSchema>;
export type RecurringItem = z.infer<typeof recurringSchema>;
export type RecurringOccurrence = z.infer<typeof occurrenceSchema>;
export type SavingsGoal = z.infer<typeof savingsGoalSchema>;
export type SavingsAllocation = z.infer<typeof savingsAllocationSchema>;
export type Loan = z.infer<typeof loanSchema>;
export type LoanPayment = z.infer<typeof loanPaymentSchema>;
export type FinancialPreferences = z.infer<typeof financialPreferencesSchema>;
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
export const CONTRIBUTION_CATEGORY = "income-event-contribution";
export const accountLabels: Record<AccountType, string> = {
  bank: "Bank account",
  savings: "Savings account",
  cash: "Cash",
  credit: "Credit card",
  wallet: "Digital wallet",
  other: "Other account",
  loan: "Loan liability",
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
