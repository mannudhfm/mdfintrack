import {
  budgetLimits,
  categories as legacyCategories,
  openingLedger,
} from "../../mocks/ledger.js";
import {
  EVENT_ID,
  UNCATEGORIZED,
  palette,
  type Account,
  type Category,
  type Dataset,
} from "./model.js";
import {
  phaseThreeCollections,
  withContributionCategory,
} from "./event-seed.js";
import { demoLoanAccount, planningSeed } from "./planning-seed.js";

const names = Object.keys(
  legacyCategories,
) as (keyof typeof legacyCategories)[];
const subcategories: Record<string, string[]> = {
  Housing: ["Rent", "Maintenance", "Household expenses"],
  "Food & groceries": ["Groceries", "Restaurants", "Food delivery", "Snacks"],
  Transport: ["Fuel", "Public transport", "Cab", "Parking"],
  Utilities: ["Electricity", "Internet", "Mobile recharge", "Water", "Gas"],
  Shopping: ["Clothing", "Electronics", "Accessories"],
  Health: ["Gym", "Medicines", "Hospital", "Health checkup"],
  Entertainment: ["Movies", "OTT subscriptions", "Outings"],
  "Family support": ["Family support", "Gifts", "Parents"],
  Vehicle: ["Service", "Insurance", "Repairs"],
  Education: ["Courses", "Books", "Certifications"],
  Financial: ["Bank charges", "Interest", "Loan-related expenses"],
  Others: ["Uncategorized expenses"],
};
const expenseIcons: Category["icon"][] = [
  "home",
  "food",
  "car",
  "wallet",
  "shopping",
  "heart",
  "tag",
  "heart",
];
function categoryId(name: string) {
  return "category-" + name.toLowerCase().replace(/[^a-z]+/g, "-");
}
export const demoBudgetLimits = Object.fromEntries(
  Object.entries(budgetLimits).map(([name, value]) => [
    categoryId(name),
    value,
  ]),
);

const categories: Category[] = [
  ...names,
  "Vehicle",
  "Education",
  "Financial",
].map((name, index) => ({
  id: categoryId(name),
  name,
  type: "expense",
  description: "",
  archived: false,
  color:
    legacyCategories[name as keyof typeof legacyCategories] ??
    palette[index % palette.length],
  icon: expenseIcons[index] ?? "tag",
  subcategories: (subcategories[name] ?? []).map((item, index) => ({
    id: categoryId(name) + "-" + index,
    name: item,
    archived: false,
  })),
}));
categories.push(
  ...[
    "Salary",
    "Bonus",
    "Freelance",
    "Business income",
    "Interest",
    "Rental income",
    "Gifts received",
    "Other income",
  ].map((name): Category => ({
    id: "income-" + name.toLowerCase().replaceAll(" ", "-"),
    name,
    type: "income",
    archived: false,
    description: "",
    color: palette[1],
    icon: "wallet",
    subcategories: [],
  })),
);

export const DEMO_SAVINGS_ACCOUNT = "savings";
const accountFixtures = [
  ["salary", "Salary account", "bank", 5_000_000, "bank"],
  [DEMO_SAVINGS_ACCOUNT, "Savings account", "savings", 9_000_000, "savings"],
  ["cash", "Cash", "cash", 3_000_000, "cash"],
  ["credit", "Credit card", "credit", 1_285_000, "card"],
] as const;
const accounts: Account[] = accountFixtures.map(
  ([id, name, type, openingBalance, icon], index) => ({
    id,
    name,
    type,
    institution: index === 2 ? "" : "Demo Bank",
    openingBalance,
    openingDate: "2026-01-01",
    lastFour: index === 3 ? "0426" : "",
    notes: "",
    color: palette[index] ?? palette[0],
    icon,
    archived: false,
    ...(index === 3
      ? { creditLimit: 15_000_000, billingDay: 5, dueDay: 22 }
      : {}),
  }),
);

export function createDemoDataset(): Dataset {
  const activeCategories = withContributionCategory(
    structuredClone(categories),
  );
  return {
    accounts: structuredClone([...accounts, demoLoanAccount]),
    categories: activeCategories,
    ...phaseThreeCollections(activeCategories, true),
    planning: planningSeed(activeCategories, true),
    transactions: openingLedger.map(
      (entry): Dataset["transactions"][number] => {
        const type = entry.type;
        const credit =
          entry.category === "Shopping" || entry.category === "Entertainment";
        const accountId = credit
          ? "credit"
          : entry.name === "Local produce"
            ? "cash"
            : "salary";
        const base = {
          id: entry.id,
          amountInPaise: entry.amount,
          date: entry.date,
          accountId,
          merchant: entry.name,
          description: "",
          notes: "",
          paymentMethod: credit
            ? "Credit card"
            : accountId === "cash"
              ? "Cash"
              : "UPI",
          source: "demo",
          createdAt: entry.date + "T12:00:00.000Z",
          updatedAt: entry.date + "T12:00:00.000Z",
        } as const;
        if (type === "transfer" || type === "repayment")
          return {
            ...base,
            type: "transfer",
            destinationAccountId:
              type === "transfer" ? DEMO_SAVINGS_ACCOUNT : "credit",
            paymentMethod: "Bank transfer",
          };
        if (type === "income")
          return {
            ...base,
            type,
            categoryId: entry.id.endsWith("-salary")
              ? "income-salary"
              : "income-freelance",
            paymentMethod: "Bank transfer",
          };
        if (type === "refund")
          return {
            ...base,
            type,
            originalTransactionId: entry.date.slice(0, 7) + "-returned",
          };
        const category = entry.category
          ? categoryId(entry.category)
          : UNCATEGORIZED;
        const parent = categories.find((item) => item.id === category);
        const subIndex =
          entry.category === "Food & groceries"
            ? entry.name === "Swiggy" || entry.name === "Zomato"
              ? 2
              : 0
            : 0;
        return {
          ...base,
          type,
          categoryId: category,
          subcategoryId: parent?.subcategories[subIndex]?.id,
          expenseClassification:
            [
              "Housing",
              "Food & groceries",
              "Transport",
              "Utilities",
              "Health",
              "Family support",
            ].includes(entry.category ?? "") &&
            !["Swiggy", "Zomato"].includes(entry.name)
              ? "essential"
              : "non-essential",
          eventId: entry.event ? EVENT_ID : undefined,
        };
      },
    ),
  };
}
