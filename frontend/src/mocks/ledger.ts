export const categories = {
  Housing: "#a48bfc",
  "Food & groceries": "#65e0bb",
  Transport: "#74a6fa",
  Utilities: "#f1b775",
  Shopping: "#f58cae",
  Health: "#8ad1e9",
  Entertainment: "#d8a2fa",
  "Family support": "#bab1ff",
  Others: "#9699af",
  Catering: "#c084fc",
  Decoration: "#fb91ba",
  Gifts: "#fbbb73",
  "Other event expenses": "#75c9ee",
} as const;

export type Category = keyof typeof categories;
export type EntryType =
  "income" | "expense" | "refund" | "transfer" | "repayment";
export type Transaction = {
  id: string;
  name: string;
  date: string;
  amount: number;
  type: EntryType;
  category?: Category;
  event?: string;
};

const regular = [
  ["Housing", 12000, "House rent", 4, 1],
  ["Food & groceries", 8000, "BigBasket", 25, 5],
  ["Transport", 4500, "HP Petrol", 23, 3],
  ["Utilities", 2500, "Airtel", 12, 3],
  ["Shopping", 4000, "Amazon", 22, 3],
  ["Health", 2000, "Apollo Pharmacy", 16, 2],
  ["Entertainment", 1500, "Netflix", 20, 2],
  ["Family support", 3000, "Family allowance", 10, 1],
  ["Others", 1000, "Swiggy", 24, 2],
] as const satisfies readonly (readonly [
  Category,
  number,
  string,
  number,
  number,
])[];

const eventItems = [
  ["Catering", 5000, "Annapurna Catering"],
  ["Decoration", 3000, "Marigold Studio"],
  ["Gifts", 2500, "Celebration gifts"],
  ["Other event expenses", 1500, "Venue supplies"],
] as const satisfies readonly (readonly [Category, number, string])[];

const monthProfiles = [
  ["2026-01", 75500, 87, 0],
  ["2026-02", 78000, 79, 0],
  ["2026-03", 79800, 91, 28],
  ["2026-04", 78000, 101, 0],
  ["2026-05", 81200, 89, 12],
  ["2026-06", 74800, 84, 19],
  ["2026-07", 82000, 102, 17],
  ["2026-08", 80100, 93, 63],
  ["2026-09", 83100, 110, 26],
  ["2026-10", 82000, 108, 83],
  ["2026-11", 85000, 100, 100],
] as const;

export const selectableMonths = monthProfiles
  .slice(5)
  .map(([month]) => month)
  .reverse();
export const latestMonth = monthProfiles.at(-1)![0];

export const openingLedger: Transaction[] = monthProfiles.flatMap(
  ([month, income, modifier, eventModifier]) => {
    const entries: Transaction[] = regular.flatMap(
      ([category, amount, name, day, count]) => {
        const netRupees =
          category === "Housing"
            ? amount
            : Math.round((amount * modifier) / 100);
        const baseRupees = Math.floor(netRupees / count);
        return Array.from({ length: count }, (_, index): Transaction => ({
          id: month + "-" + category + "-" + index,
          name:
            category === "Food & groceries"
              ? (["BigBasket", "Swiggy", "Local produce", "Zomato", "DMart"][
                  index
                ] ?? name)
              : name,
          date:
            month +
            "-" +
            String(day - (index === 0 ? 0 : index * 3)).padStart(2, "0"),
          amount:
            (index === 0 ? netRupees - baseRupees * (count - 1) : baseRupees) *
            100,
          category,
          type: "expense",
        }));
      },
    );
    if (eventModifier)
      entries.push(
        ...eventItems.map(([category, amount, name], index): Transaction => ({
          id: month + "-event-" + index,
          name,
          date: month + "-" + (8 + index * 3).toString().padStart(2, "0"),
          amount: amount * eventModifier,
          category,
          type: "expense",
          event: "Family Celebration",
        })),
      );
    entries.push(
      {
        id: month + "-salary",
        name: "Monthly salary",
        date: month + "-01",
        amount: (income - 5000) * 100,
        type: "income",
      },
      {
        id: month + "-freelance",
        name: "Freelance project",
        date: month + "-21",
        amount: 500000,
        type: "income",
      },
      {
        id: month + "-transfer",
        name: "Transfer to savings",
        date: month + "-03",
        amount: 800000,
        type: "transfer",
      },
      {
        id: month + "-repayment",
        name: "Credit card payment",
        date: month + "-06",
        amount: 320000,
        type: "repayment",
      },
      {
        id: month + "-returned",
        name: "Amazon · Returnable order",
        date: month + "-07",
        amount: 45000,
        category: "Shopping",
        type: "expense",
      },
      {
        id: month + "-refund",
        name: "Amazon refund",
        date: month + "-14",
        amount: 45000,
        category: "Shopping",
        type: "refund",
      },
    );
    return entries;
  },
);

export const budgetLimits: Partial<Record<Category, number>> = {
  Housing: 1400000,
  "Food & groceries": 900000,
  Transport: 550000,
  Utilities: 400000,
  Shopping: 350000,
  Health: 300000,
  Entertainment: 200000,
  "Family support": 300000,
  Others: 100000,
};

export const upcoming = [
  {
    name: "House rent",
    day: "01",
    amount: 1200000,
    status: "Due soon",
    icon: "home",
  },
  {
    name: "Airtel Fiber",
    day: "04",
    amount: 79900,
    status: "Autopay",
    icon: "wifi",
  },
  {
    name: "Mobile recharge",
    day: "06",
    amount: 29900,
    status: "Upcoming",
    icon: "phone",
  },
  {
    name: "Life insurance",
    day: "08",
    amount: 250000,
    status: "Autopay",
    icon: "shield",
  },
  {
    name: "Vehicle EMI",
    day: "11",
    amount: 680000,
    status: "Upcoming",
    icon: "car",
  },
  {
    name: "Netflix",
    day: "15",
    amount: 64900,
    status: "Autopay",
    icon: "play",
  },
] as const;

export const goals = [
  { name: "Emergency fund", share: 36, target: 25000000 },
  { name: "Car down payment", share: 19, target: 20000000 },
  { name: "Property purchase", share: 45, target: 100000000 },
];
