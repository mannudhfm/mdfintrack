import type {
  Account,
  Category,
  FinancialPreferences,
  Planning,
  RecurringItem,
} from "./model.js";

export const defaultFinancialPreferences: FinancialPreferences = {
  currency: "Symbol",
  dateFormat: "DD MMM YYYY",
  yearStart: 4,
  pageSize: 10,
  reportPeriod: "Current month",
  budgetWarning: 80,
  reminders: {
    budgets: true,
    recurring: true,
    overdue: true,
    emi: true,
    goals: true,
  },
};
const limits = [
  ["housing", 1400000],
  ["food-groceries", 900000],
  ["transport", 550000],
  ["utilities", 400000],
  ["shopping", 350000],
  ["health", 300000],
  ["entertainment", 200000],
  ["family-support", 300000],
  ["others", 100000],
] as const;
const month = "2026-11";
const recurringExamples = [
  ["rent", "House rent", 1200000, "housing", "01", false],
  ["internet", "Airtel Fiber", 79900, "utilities", "05", false],
  ["netflix", "Netflix", 64900, "entertainment", "12", true],
  ["insurance", "Health insurance", 220000, "health", "15", false],
] as const;

export const demoLoanAccount: Account = {
  id: "demo-vehicle-liability",
  type: "loan",
  name: "Demo vehicle financing",
  institution: "Demo Bank",
  openingBalance: 22500000,
  openingDate: "2026-11-01",
  lastFour: "",
  color: "#a48bfc",
  icon: "car",
  notes: "Fictional pre-existing opening principal.",
  archived: false,
};

export function planningSeed(
  categories: Category[],
  seedExtras = false,
): Planning {
  const known = new Set(categories.map(({ id }) => id));
  const plan: Planning = {
    budgets: [{ month, amount: 4500000, warning: 80 }],
    categoryBudgets: limits
      .filter(([key]) => known.has("category-" + key))
      .map(([key, amount]) => ({
        id: "demo-nov-budget-" + key,
        month,
        categoryId: "category-" + key,
        amount,
      })),
    recurring: [],
    occurrences: [],
    goals: [],
    savings: [],
    loans: [],
    loanPayments: [],
    preferences: structuredClone(defaultFinancialPreferences),
  };
  if (!seedExtras) return plan;
  plan.recurring = recurringExamples.map(
    ([key, name, amount, category, day, subscription]): RecurringItem => ({
      id: "demo-recurring-" + key,
      name,
      merchant: name,
      description: "",
      notes: "",
      amount,
      variable: false,
      categoryId: "category-" + category,
      accountId: "salary",
      paymentMethod: "UPI",
      frequency: "Monthly",
      interval: 1,
      start: "2026-12-01",
      firstDue: "2026-12-" + day,
      anchor: "2026-12-" + day,
      reminderDays: 7,
      status: "Active",
      subscription,
    }),
  );
  plan.goals = [
    {
      id: "demo-goal-emergency",
      name: "Emergency fund",
      type: "Emergency fund",
      amount: 25000000,
      target: "2027-12-31",
      start: "2026-11-01",
      linkedAccountId: "savings",
      priority: "High",
      color: "#65e0bb",
      icon: "heart",
      notes: "",
      status: "Active",
    },
    {
      id: "demo-goal-car",
      name: "Car down payment",
      type: "Car purchase",
      amount: 30000000,
      target: "2028-03-31",
      start: "2026-11-01",
      linkedAccountId: "savings",
      priority: "Normal",
      color: "#a48bfc",
      icon: "car",
      notes: "",
      status: "Active",
    },
  ];
  plan.savings = [
    {
      id: "demo-reservation-emergency",
      goalId: "demo-goal-emergency",
      accountId: "savings",
      amount: 4500000,
      kind: "reserve",
      date: "2026-11-01",
      notes: "Reserved from the existing demo savings balance.",
    },
  ];
  plan.loans = [
    {
      id: "demo-vehicle-loan",
      name: demoLoanAccount.name,
      lender: "Demo Bank",
      type: "Vehicle loan",
      liabilityId: demoLoanAccount.id,
      principal: 35000000,
      annualBps: 950,
      rateType: "Fixed",
      start: "2025-05-10",
      months: 36,
      emi: 1110000,
      firstDue: "2026-12-10",
      accountId: "salary",
      processingFee: 0,
      notes: "Opening principal predates tracked payments.",
      status: "Active",
    },
  ];
  return plan;
}
