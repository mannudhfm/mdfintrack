import {
  CONTRIBUTION_CATEGORY,
  EVENT_ID,
  palette,
  type Category,
  type Dataset,
  type EventRecord,
  type MerchantRule,
} from "./model.js";

export const legacyEvent: EventRecord = {
  id: EVENT_ID,
  name: "Family Celebration",
  type: "Family function",
  status: "In progress",
  archived: false,
  description: "A shared workspace for the family celebration.",
  start: "2026-03-01",
  end: "2026-12-12",
  budget: 3200000,
  location: "",
  notes: "",
  icon: "heart",
  color: palette[0],
};
const additionalEvents: EventRecord[] = [
  {
    ...legacyEvent,
    id: "demo-family-trip",
    name: "Winter family trip",
    type: "Trip",
    status: "Planned",
    start: "2026-12-20",
    end: "2026-12-24",
    budget: 5000000,
    icon: "car",
    color: palette[2],
    description: "Travel and lodging plans.",
  },
  {
    ...legacyEvent,
    id: "demo-birthday",
    name: "Birthday gathering",
    type: "Birthday",
    status: "Planned",
    start: "2027-01-17",
    end: "2027-01-17",
    budget: null,
    icon: "tag",
    color: palette[4],
    description: "A small family birthday.",
  },
];

const defaults = [
  ["swiggy", "category-food-groceries", "category-food-groceries-2", "debit"],
  ["zomato", "category-food-groceries", "category-food-groceries-2", "debit"],
  [
    "bigbasket",
    "category-food-groceries",
    "category-food-groceries-0",
    "debit",
  ],
  ["hp petrol", "category-transport", "category-transport-0", "debit"],
  ["indian oil", "category-transport", "category-transport-0", "debit"],
  ["airtel", "category-utilities", "category-utilities-1", "debit"],
  ["netflix", "category-entertainment", "category-entertainment-1", "debit"],
  ["salary credit", "income-salary", undefined, "credit"],
] as const;

export function phaseThreeCollections(
  categories: Category[],
  seedExtras = false,
): Pick<
  Dataset,
  | "events"
  | "allocations"
  | "vendors"
  | "contributions"
  | "merchantRules"
  | "importBatches"
> {
  const merchantRules = defaults.flatMap(
    ([match, categoryId, subcategoryId, direction], i): MerchantRule[] => {
      const category = categories.find(({ id }) => id === categoryId);
      if (
        !category ||
        category.type !== (direction === "debit" ? "expense" : "income")
      )
        return [];
      return [
        {
          id: "demo-rule-" + i,
          match,
          mode: "contains",
          direction,
          categoryId,
          subcategoryId: category.subcategories.some(
            ({ id }) => id === subcategoryId,
          )
            ? subcategoryId
            : undefined,
          priority: 20,
          active: true,
        },
      ];
    },
  );
  return {
    events: structuredClone([
      legacyEvent,
      ...(seedExtras ? additionalEvents : []),
    ]),
    allocations: seedExtras
      ? [
          {
            id: "demo-catering-allocation",
            eventId: EVENT_ID,
            label: "Catering",
            categoryId: "category-catering",
            amount: 1600000,
            archived: false,
          },
        ]
      : [],
    vendors: seedExtras
      ? [
          {
            id: "demo-hall",
            eventId: EVENT_ID,
            name: "Mango Grove Hall",
            service: "Venue",
            categoryId: "category-other-event-expenses",
            agreed: 750000,
            contact: "",
            due: "2026-12-05",
            notes: "",
            cancelled: false,
          },
        ]
      : [],
    contributions: [],
    merchantRules,
    importBatches: [],
  };
}

export function withContributionCategory(categories: Category[]): Category[] {
  if (categories.some(({ id }) => id === CONTRIBUTION_CATEGORY))
    return categories;
  const names = new Set(
    categories
      .filter(({ type }) => type === "income")
      .map(({ name }) => name.trim().toLowerCase()),
  );
  let name = "Event Contribution",
    suffix = 1;
  while (names.has(name.toLowerCase()))
    name = "Event Contribution (" + ++suffix + ")";
  return [
    ...categories,
    {
      id: CONTRIBUTION_CATEGORY,
      name,
      type: "income",
      description: "Non-repayable event receipts.",
      color: palette[1],
      icon: "wallet",
      archived: false,
      subcategories: [],
    },
  ];
}
