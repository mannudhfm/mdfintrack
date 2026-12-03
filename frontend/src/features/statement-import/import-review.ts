import { differenceInCalendarDays, parseISO } from "date-fns";
import { affectsAccount, remainingRefund } from "../financial/calculations.js";
import { acceptsNewEventEntries } from "../financial/event-calculations.js";
import {
  CONTRIBUTION_CATEGORY,
  UNCATEGORIZED,
  dateSchema,
  monthSchema,
  moneySchema,
  type Dataset,
  type Transaction,
  type TransactionType,
} from "../financial/model.js";
import type {
  ExtractedRow,
  Extraction,
  StatementSpec,
} from "./statement-fixtures.js";

export type ReviewRow = ExtractedRow & {
  sourceDate?: string;
  sourceMerchant?: string;
  type: TransactionType | "";
  classStatus:
    | "Matched rule"
    | "Suggested category"
    | "Needs review"
    | "Uncategorized"
    | "Reviewed";
  categoryId: string;
  subcategoryId: string;
  eventId: string;
  accountId: string;
  counterpartId: string;
  originalId: string;
  selected: boolean;
  keepSeparate: boolean;
};
export type StatementContext = StatementSpec & {
  key: string;
  name: string;
  previewId?: string;
  previewRevision?: number;
  acknowledgeIssues?: boolean;
};
export type ImportRequest = {
  context: StatementContext;
  rows: ReviewRow[];
  batchId: string;
  importedAt: string;
};
export type Duplicate = {
  status: "Unique" | "Possible" | "Confirmed";
  explanation?: string;
  matchId?: string;
};
export const normalize = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const normalizeReference = (value: string) =>
  value.normalize("NFKC").trim().toUpperCase();

export function accountCompatible(spec: StatementSpec, data: Dataset) {
  const account = data.accounts.find(
    ({ id, archived }) => id === spec.accountId && !archived,
  );
  return Boolean(
    account &&
    (spec.type === "credit"
      ? account.type === "credit"
      : account.type === "bank" || account.type === "savings"),
  );
}

export function classify(
  row: ExtractedRow,
  accountId: string,
  data: Dataset,
): ReviewRow {
  const base: ReviewRow = {
    ...row,
    sourceDate: row.date,
    sourceMerchant: row.merchant,
    accountId,
    type: "",
    classStatus: "Needs review",
    categoryId: "",
    subcategoryId: "",
    eventId: "",
    counterpartId: "",
    originalId: "",
    selected: false,
    keepSeparate: false,
  };
  const description = normalize(row.description),
    merchant = normalize(row.merchant);
  if (
    /\b(refund|repayment|reversal|withdrawal|personal|own account|unrecognized|loan|emi)\b/.test(
      description,
    )
  )
    return base;
  const directionType = row.direction === "debit" ? "expense" : "income";
  const rules = data.merchantRules
    .filter((rule) => {
      const category = data.categories.find(({ id }) => id === rule.categoryId);
      const sub = category?.subcategories.find(
        ({ id }) => id === rule.subcategoryId,
      );
      const query = normalize(rule.match);
      return (
        rule.active &&
        query &&
        rule.direction === row.direction &&
        (!rule.accountId || rule.accountId === accountId) &&
        category?.type === directionType &&
        !category.archived &&
        category.id !== CONTRIBUTION_CATEGORY &&
        (!rule.subcategoryId || (sub && !sub.archived)) &&
        (rule.mode === "exact"
          ? [merchant, description].includes(query)
          : (" " + description + " ").includes(" " + query + " ") ||
            (" " + merchant + " ").includes(" " + query + " "))
      );
    })
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        Number(Boolean(b.accountId)) - Number(Boolean(a.accountId)) ||
        Number(b.mode === "exact") - Number(a.mode === "exact") ||
        a.id.localeCompare(b.id),
    );
  const rule = rules[0];
  if (rule)
    return {
      ...base,
      type: directionType,
      categoryId: rule.categoryId,
      subcategoryId: rule.subcategoryId ?? "",
      classStatus: "Matched rule",
      selected: true,
    };
  if (row.direction === "debit" && /\bamazon\b/.test(description)) {
    const shopping = data.categories.find(
      ({ id, archived }) => id === "category-shopping" && !archived,
    );
    return shopping
      ? {
          ...base,
          type: "expense",
          categoryId: shopping.id,
          classStatus: "Suggested category",
        }
      : base;
  }
  if (
    row.direction === "debit" &&
    /\b(parking|purchase|merchant)\b/.test(description)
  )
    return {
      ...base,
      type: "expense",
      categoryId: UNCATEGORIZED,
      classStatus: "Uncategorized",
    };
  return base;
}

export function sourceIdentity(
  row: ExtractedRow & { sourceDate?: string },
  context: StatementContext,
) {
  const source = [context.accountId, normalize(context.institution)];
  return {
    key: JSON.stringify([...source, context.key, row.rowId]),
    referenceKey: row.reference
      ? JSON.stringify([...source, normalizeReference(row.reference)])
      : undefined,
    fingerprint: JSON.stringify([
      ...source,
      row.sourceDate ?? row.date,
      row.amount,
      row.direction,
      normalize(row.description),
    ]),
  };
}

export function transferSides(row: ReviewRow): [string, string] {
  return row.direction === "debit"
    ? [row.accountId, row.counterpartId]
    : [row.counterpartId, row.accountId];
}

export function allowedStatementTypes(row: ExtractedRow): TransactionType[] {
  const description = normalize(row.description);
  if (/\b(credit card repayment|own account)\b/.test(description))
    return ["transfer"];
  if (row.direction === "credit" && /\brefund\b/.test(description))
    return ["refund"];
  return row.direction === "debit"
    ? ["expense", "transfer"]
    : ["income", "transfer", "refund"];
}

export function duplicateStatus(
  row: ReviewRow,
  context: StatementContext,
  data: Dataset,
  peers: ReviewRow[] = [],
): Duplicate {
  const identity = sourceIdentity(row, context);
  const reference = row.reference
    ? normalizeReference(row.reference)
    : undefined;
  const description = normalize(row.description);
  const merchant = normalize(row.merchant);
  for (const batch of data.importBatches) {
    if (batch.undoneAt) continue;
    const receipt = batch.receipts.find(
      (item) =>
        item.key === identity.key ||
        (identity.referenceKey && item.referenceKey === identity.referenceKey),
    );
    if (receipt)
      return {
        status: "Confirmed",
        explanation:
          "This source row or bank reference was previously imported.",
        matchId: receipt.id,
      };
  }
  for (const peer of peers) {
    if (peer === row) continue;
    if (
      peer.rowId === row.rowId ||
      (reference !== undefined &&
        peer.reference &&
        normalizeReference(peer.reference) === reference)
    )
      return {
        status: "Confirmed",
        explanation: "Repeated source identity within this statement.",
      };
  }
  let possible: Duplicate | undefined;
  for (const item of data.transactions) {
    if (
      reference !== undefined &&
      item.source === "statement" &&
      item.accountId === context.accountId &&
      normalizeReference(item.externalId ?? "") === reference
    ) {
      const accountInstitution = data.accounts.find(
        ({ id }) => id === item.accountId,
      )?.institution;
      if (
        accountInstitution &&
        normalize(accountInstitution) === normalize(context.institution)
      )
        return {
          status: "Confirmed",
          explanation:
            "Bank reference already exists for this account and institution.",
          matchId: item.id,
        };
    }
    if (
      item.amountInPaise !== row.amount ||
      !affectsAccount(item, row.accountId)
    )
      continue;
    if (
      row.type === "transfer" &&
      row.counterpartId &&
      item.type === "transfer"
    ) {
      const [from, to] = transferSides(row);
      if (
        from === item.accountId &&
        to === item.destinationAccountId &&
        Math.abs(
          differenceInCalendarDays(parseISO(item.date), parseISO(row.date)),
        ) <= 3
      ) {
        const opposite =
          item.statement &&
          item.statement.accountId !== context.accountId &&
          item.statement.direction !== row.direction;
        if (
          opposite &&
          reference !== undefined &&
          item.statement?.reference &&
          reference === normalizeReference(item.statement.reference)
        )
          return {
            status: "Confirmed",
            explanation:
              "The opposite statement side already recorded this transfer with the same reference. Skip this row and use the existing transfer.",
            matchId: item.id,
          };
        if (opposite || !possible)
          possible = {
            status: "Possible",
            explanation: opposite
              ? "This may be the opposite statement side of a recorded transfer. Keep it only if you verified that a separate transfer occurred."
              : "A transfer with the same accounts and amount posted within three days.",
            matchId: item.id,
          };
      }
    }
    const direction =
      item.type === "expense" ||
      (item.type === "transfer" && item.accountId === row.accountId)
        ? "debit"
        : "credit";
    if (
      item.date === row.date &&
      direction === row.direction &&
      (normalize(item.statement?.description ?? item.description) ===
        description ||
        normalize(item.merchant) === merchant)
    )
      possible ??= {
        status: "Possible",
        explanation:
          "A ledger entry shares the posting date, amount, direction, and merchant or description.",
        matchId: item.id,
      };
  }
  if (possible) return possible;
  const similar = peers.some(
    (peer) =>
      peer !== row &&
      peer.accountId === row.accountId &&
      peer.date === row.date &&
      peer.amount === row.amount &&
      ((peer.direction === row.direction &&
        normalize(peer.description) === description) ||
        (peer.type === "transfer" &&
          row.type === "transfer" &&
          transferSides(peer).join("|") === transferSides(row).join("|"))),
  );
  return similar
    ? {
        status: "Possible",
        explanation: "A similar row appears in this statement.",
      }
    : { status: "Unique" };
}

export function rowIssue(row: ReviewRow, data: Dataset): string {
  if (
    !row.type ||
    row.classStatus === "Suggested category" ||
    row.classStatus === "Needs review"
  )
    return "Review the transaction type before import.";
  if (
    !dateSchema.safeParse(row.date).success ||
    !moneySchema.safeParse(row.amount).success ||
    row.amount <= 0 ||
    !row.merchant.trim() ||
    row.merchant.trim().length > 80
  )
    return "Check the merchant, posting date, and amount.";
  if (!allowedStatementTypes(row).includes(row.type))
    return "This type does not match the statement movement. Owned-account transfers and card repayments must stay transfers.";
  const account = data.accounts.find(
    ({ id, archived }) => id === row.accountId && !archived,
  );
  if (!account || account.openingDate > row.date)
    return "Choose an active account already open on the posting date.";
  if (row.type === "expense" || row.type === "income") {
    const category = data.categories.find(({ id }) => id === row.categoryId);
    if (
      !category ||
      category.archived ||
      category.type !== row.type ||
      category.id === CONTRIBUTION_CATEGORY ||
      (row.subcategoryId &&
        !category.subcategories.some(
          (sub) => sub.id === row.subcategoryId && !sub.archived,
        ))
    )
      return "Choose a compatible active category and subcategory.";
    if (
      row.type === "expense" &&
      row.eventId &&
      !data.events.some(
        (event) => event.id === row.eventId && acceptsNewEventEntries(event),
      )
    )
      return "Choose an event that accepts new expenses.";
  }
  if (
    row.type === "transfer" &&
    (row.counterpartId === row.accountId ||
      !data.accounts.some(
        (item) =>
          item.id === row.counterpartId &&
          !item.archived &&
          item.type !== "loan" &&
          item.openingDate <= row.date,
      ))
  )
    return "Choose a different active transfer account already open on the posting date.";
  if (row.type === "refund") {
    const original = data.transactions.find(({ id }) => id === row.originalId);
    if (
      original?.type !== "expense" ||
      original.date > row.date ||
      remainingRefund(original, data.transactions) < row.amount
    )
      return "Choose an original expense with sufficient refundable amount.";
  }
  return "";
}

export function makeReview(
  extraction: Extract<Extraction, { state: "completed" }>,
  spec: StatementSpec,
  data: Dataset,
) {
  const context = { ...spec, key: extraction.key, name: extraction.name };
  const rows = extraction.rows.map((row) =>
    classify(row, spec.accountId, data),
  );
  return {
    context,
    rows: rows.map((row) => ({
      ...row,
      selected:
        row.selected &&
        duplicateStatus(row, context, data, rows).status === "Unique" &&
        !rowIssue(row, data),
    })),
  };
}

export function specIssue(spec: StatementSpec, data: Dataset) {
  if (!monthSchema.safeParse(spec.period).success)
    return "Choose a valid statement month.";
  if (!accountCompatible(spec, data))
    return "Choose an active bank or credit card account that matches the statement type.";
  return "";
}

export function toLedgerTransaction(
  row: ReviewRow,
  context: StatementContext,
  id: string,
  batchId: string,
  importedAt: string,
): Transaction | null {
  const statement = {
    batchId,
    accountId: context.accountId,
    institution: context.institution,
    statementKey: context.key,
    rowId: row.rowId,
    reference: row.reference,
    description: row.description,
    originalDate: row.sourceDate ?? row.date,
    direction: row.direction,
    fingerprint: sourceIdentity(row, context).fingerprint,
    importedAt,
  };
  const base = {
    id,
    statement,
    externalId: row.reference,
    accountId: row.accountId,
    merchant: row.merchant.trim(),
    date: row.date,
    amountInPaise: row.amount,
    source: "statement_import",
    editRevision: 0,
    description: row.description,
    notes: "",
    paymentMethod: context.type === "credit" ? "Credit card" : "Bank transfer",
    createdAt: importedAt,
    updatedAt: importedAt,
  } as const;
  switch (row.type) {
    case "expense":
      return {
        ...base,
        type: row.type,
        categoryId: row.categoryId,
        subcategoryId: row.subcategoryId || undefined,
        eventId: row.eventId || undefined,
        expenseClassification: "non-essential",
      };
    case "income":
      return {
        ...base,
        type: row.type,
        categoryId: row.categoryId,
        subcategoryId: row.subcategoryId || undefined,
      };
    case "refund":
      return { ...base, type: row.type, originalTransactionId: row.originalId };
    case "transfer": {
      const [accountId, destinationAccountId] = transferSides(row);
      return { ...base, type: row.type, accountId, destinationAccountId };
    }
    default:
      return null;
  }
}
