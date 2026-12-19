import {
  CONTRIBUTION_CATEGORY,
  type Category,
  type Dataset,
  type MerchantRule,
  type TransactionType,
} from "../financial/model.js";
import type { ExtractedRow } from "./statement-fixtures.js";
import {
  normalizeMerchant,
  statementMerchant,
} from "./merchant-normalization.js";
import { normalize } from "./statement-text.js";

export const suggestionSources = [
  "User merchant rule",
  "Historical preference",
  "Built-in merchant mapping",
  "Description rule",
  "No reliable match",
  "User selection",
] as const;
type Source = (typeof suggestionSources)[number];
type Ordinary = "income" | "expense";
type Target = { categoryId: string; subcategoryId?: string };
export type Suggestion = Partial<Target> & {
  merchant: string;
  type?: TransactionType;
  source: Source;
  reason: string;
  reliability: "High" | "Moderate" | "Uncertain";
  reviewRequired: boolean;
  ruleId?: string;
  conflicts?: { ruleId: string; categoryId: string }[];
};
type Mapping = {
  aliases: string[];
  categories: string[];
  sub?: string;
  type?: Ordinary;
};

const builtIn: Mapping[] = [
  {
    aliases: ["swiggy", "zomato"],
    categories: ["Food & groceries", "Dining", "Food and dining"],
    sub: "Food delivery",
  },
  {
    aliases: ["bigbasket", "blinkit", "zepto", "dmart"],
    categories: ["Groceries", "Food & groceries"],
    sub: "Groceries",
  },
  {
    aliases: ["amazon", "amazon marketplace", "flipkart", "myntra", "ajio"],
    categories: ["Shopping"],
  },
  {
    aliases: ["uber", "ola cabs", "rapido"],
    categories: ["Transport", "Transportation"],
    sub: "Cab",
  },
  {
    aliases: ["indian oil", "bharat petroleum", "hindustan petroleum"],
    categories: ["Fuel", "Transport"],
    sub: "Fuel",
  },
  {
    aliases: ["irctc", "makemytrip", "indigo airlines"],
    categories: ["Travel", "Transport"],
  },
  {
    aliases: ["pvr inox", "bookmyshow"],
    categories: ["Entertainment"],
    sub: "Movies",
  },
  {
    aliases: ["bescom", "tata power", "adani electricity"],
    categories: ["Utilities"],
    sub: "Electricity",
  },
  {
    aliases: ["airtel", "airtel broadband", "jio", "jiofiber", "bsnl"],
    categories: ["Mobile and internet", "Utilities"],
    sub: "Internet",
  },
  {
    aliases: ["apollo pharmacy", "tata 1mg", "netmeds"],
    categories: ["Health", "Healthcare"],
    sub: "Medicines",
  },
  { aliases: ["coursera", "udemy"], categories: ["Education"], sub: "Courses" },
  {
    aliases: ["lic of india", "star health insurance"],
    categories: ["Insurance"],
    sub: "Insurance",
  },
  {
    aliases: ["netflix", "spotify", "hotstar"],
    categories: ["Subscriptions", "Entertainment"],
    sub: "OTT subscriptions",
  },
];

const descriptions: Mapping[] = [
  {
    aliases: ["monthly rent", "house rent", "apartment rent"],
    categories: ["Rent", "Housing"],
    sub: "Rent",
  },
  {
    aliases: ["electricity bill", "power bill", "water bill"],
    categories: ["Utilities"],
  },
  {
    aliases: ["mobile recharge", "mobile bill"],
    categories: ["Mobile and internet", "Utilities"],
    sub: "Mobile recharge",
  },
  {
    aliases: ["tuition fee", "school fee", "course fee"],
    categories: ["Education"],
  },
  { aliases: ["insurance premium"], categories: ["Insurance"] },
  {
    aliases: ["salary credit", "salary cr", "payroll credit", "monthly salary"],
    categories: ["Salary"],
    type: "income",
  },
  {
    aliases: [
      "bank charges",
      "account maintenance charge",
      "atm fee",
      "sms alert charge",
    ],
    categories: ["Bank charges", "Financial"],
    sub: "Bank charges",
  },
  {
    aliases: ["loan interest", "interest on loan"],
    categories: ["Financial", "Interest"],
    sub: "Interest",
  },
];

const aliases = new Map(
  builtIn.flatMap((item) => item.aliases.map((name) => [name, item] as const)),
);
const matchesPhrase = (value: string, phrase: string) =>
  (" " + value + " ").includes(" " + phrase + " ");
const ruleRank = (rule: MerchantRule) =>
  rule.priority * 4 +
  Number(Boolean(rule.accountId)) * 2 +
  Number(rule.mode === "exact");

export function movementHint(
  description: string,
  direction: ExtractedRow["direction"],
) {
  if (
    /\b(?:bank charges|atm fee|loan interest|interest on loan)\b/u.test(
      description,
    )
  )
    return undefined;
  if (
    /\b(?:credit card (?:repayment|payment|bill pay)|own account|internal transfer|self transfer)\b/u.test(
      description,
    )
  )
    return {
      type: "transfer",
      reason:
        "Verify the other account and whether this transfer is already recorded.",
    } as const;
  if (direction === "credit" && /\b(?:refund|reversal)\b/u.test(description))
    return {
      type: "refund",
      reason: "Identify the original expense and verify the refundable amount.",
    } as const;
  if (/\b(?:loan|emi|principal repayment|disbursement)\b/u.test(description))
    return {
      reason:
        "Verify the loan and split principal from interest or fees using the loan workflow.",
    };
  if (
    /\b(?:cash withdrawal|atm withdrawal|cash deposit|withdrawal)\b/u.test(
      description,
    ) ||
    description.startsWith("atm ")
  )
    return {
      type: "transfer",
      reason: "Check whether this movement belongs to a tracked cash account.",
    } as const;
  if (
    /\b(?:event contribution|contribution receipt|vendor refund|reversal|personal|unrecognized|repayment)\b/u.test(
      description,
    )
  )
    return {
      reason:
        "Verify the movement and any required event, vendor, or account link.",
    };
}

export function createCategorizer(data: Dataset) {
  const categories = new Map(
    data.categories
      .filter(({ archived, id }) => !archived && id !== CONTRIBUTION_CATEGORY)
      .map((category) => [category.id, category]),
  );
  const names = new Map<string, Category[]>();
  for (const category of categories.values()) {
    const key = category.type + ":" + normalize(category.name);
    const options = names.get(key) ?? [];
    options.push(category);
    names.set(key, options);
  }
  const valid = (target: Target, type: Ordinary) => {
    const category = categories.get(target.categoryId);
    return (
      category?.type === type &&
      (!target.subcategoryId ||
        category.subcategories.some(
          ({ id, archived }) => id === target.subcategoryId && !archived,
        ))
    );
  };
  const exactRules = new Map<string, MerchantRule[]>();
  const containsRules: MerchantRule[] = [];
  for (const rule of data.merchantRules) {
    if (!rule.active) continue;
    const pattern = normalize(rule.match);
    if (!pattern) continue;
    if (rule.mode === "contains") containsRules.push(rule);
    else {
      const rules = exactRules.get(pattern) ?? [];
      rules.push(rule);
      exactRules.set(pattern, rules);
    }
  }
  const history = new Map<
    string,
    { target: Target; count: number; conflict: boolean }
  >();
  for (const entry of data.transactions) {
    if (
      entry.source !== "manual" ||
      (entry.type !== "expense" && entry.type !== "income") ||
      entry.eventId ||
      !valid(entry, entry.type)
    )
      continue;
    const merchant = normalizeMerchant(entry.merchant);
    if (!merchant.key || merchant.personalAddress) continue;
    const key = entry.accountId + "\0" + entry.type + "\0" + merchant.key;
    const known = history.get(key);
    if (known) {
      known.count++;
      known.conflict ||=
        known.target.categoryId !== entry.categoryId ||
        known.target.subcategoryId !== entry.subcategoryId;
    } else
      history.set(key, {
        target: {
          categoryId: entry.categoryId,
          subcategoryId: entry.subcategoryId,
        },
        count: 1,
        conflict: false,
      });
  }
  function resolve(mapping: Mapping, type: Ordinary): Target | undefined {
    for (const label of mapping.categories) {
      const candidates = names.get(type + ":" + normalize(label));
      if (!candidates) continue;
      if (candidates.length !== 1) return;
      const category = candidates[0]!;
      const sub = category.subcategories.filter(
        (item) =>
          !item.archived &&
          normalize(item.name) === normalize(mapping.sub ?? ""),
      );
      return {
        categoryId: category.id,
        subcategoryId: sub.length === 1 ? sub[0]!.id : undefined,
      };
    }
  }
  return (row: ExtractedRow, accountId: string): Suggestion => {
    const description = normalize(row.description);
    const merchant = statementMerchant(row);
    const type = row.direction === "debit" ? "expense" : "income";
    const baseline: Suggestion = {
      merchant: merchant.name || row.merchant,
      source: "No reliable match",
      reason:
        "Choose the transaction type and category after checking the source.",
      reliability: "Uncertain",
      reviewRequired: true,
    };
    const special = movementHint(description, row.direction);
    if (special) return { ...baseline, ...special };
    baseline.type = type;
    const keys = new Set([merchant.key, normalize(row.merchant), description]);
    const rules = new Set([
      ...Array.from(keys).flatMap((key) => exactRules.get(key) ?? []),
      ...containsRules.filter((rule) => {
        const pattern = normalize(rule.match);
        return (
          matchesPhrase(description, pattern) ||
          matchesPhrase(merchant.key, pattern)
        );
      }),
    ]);
    const applicable = [...rules]
      .filter(
        (rule) =>
          (!rule.accountId || rule.accountId === accountId) &&
          rule.direction === row.direction &&
          valid(rule, type),
      )
      .sort((a, b) => ruleRank(b) - ruleRank(a) || a.id.localeCompare(b.id));
    const rule = applicable[0];
    if (rule) {
      const conflicts = applicable.filter(
        ({ categoryId, subcategoryId }) =>
          categoryId !== rule.categoryId ||
          subcategoryId !== rule.subcategoryId,
      );
      const tied = conflicts.some(
        (other) => ruleRank(other) === ruleRank(rule),
      );
      return {
        ...baseline,
        type,
        categoryId: rule.categoryId,
        subcategoryId: rule.subcategoryId,
        ruleId: rule.id,
        source: "User merchant rule",
        reason: tied
          ? "Equally ranked rules disagree. Choose the category."
          : "Matched an active " + rule.mode + " merchant rule.",
        reliability: tied ? "Uncertain" : "High",
        reviewRequired: tied,
        conflicts: conflicts.length
          ? [rule, ...conflicts].map(({ id, categoryId }) => ({
              ruleId: id,
              categoryId,
            }))
          : undefined,
      };
    }
    if (
      rules.size &&
      [...rules].some(
        (rule) =>
          rule.direction === row.direction &&
          (!rule.accountId || rule.accountId === accountId),
      )
    )
      return {
        ...baseline,
        reason:
          "A matching rule points to an unavailable category or subcategory.",
      };
    if (!merchant.personalAddress) {
      const past = history.get(accountId + "\0" + type + "\0" + merchant.key);
      if (past && past.count >= 3 && !past.conflict)
        return {
          ...baseline,
          ...past.target,
          type,
          source: "Historical preference",
          reliability: "Moderate",
          reason:
            past.count +
            " manual entries for this merchant and account use the same category.",
        };
      if (past?.conflict)
        return {
          ...baseline,
          reason: "Manual entries for this merchant use different categories.",
        };
      const mapping =
        type === "expense" ? aliases.get(merchant.key) : undefined;
      if (mapping) {
        const target = resolve(mapping, type);
        return target
          ? {
              ...baseline,
              ...target,
              type,
              source: "Built-in merchant mapping",
              reliability: "Moderate",
              reason:
                "Matched an exact merchant name in the built-in dictionary.",
            }
          : {
              ...baseline,
              reason:
                "The merchant matches the dictionary. The suggested category is unavailable.",
            };
      }
    }
    const matching = descriptions.filter(
      (mapping) =>
        (mapping.type ?? "expense") === type &&
        mapping.aliases.some((phrase) => matchesPhrase(description, phrase)),
    );
    const mapping = matching.length === 1 ? matching[0] : undefined;
    const target = mapping && resolve(mapping, type);
    return target
      ? {
          ...baseline,
          ...target,
          type,
          source: "Description rule",
          reliability: "Moderate",
          reason: "Matched a specific statement description phrase.",
        }
      : baseline;
  };
}
