import { dayLabel } from "../../utils/format.js";
import { statementAccountLabel } from "./destination-account.js";
import { normalize } from "./statement-text.js";
import { createCategorizer, type Suggestion } from "./categorization.js";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { affectsAccount, remainingRefund } from "../financial/calculations.js";
import { acceptsNewEventEntries } from "../financial/event-calculations.js";
import {
  CONTRIBUTION_CATEGORY,
  UNCATEGORIZED,
  dateSchema,
  monthSchema,
  moneySchema,
  type Account,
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
  sourceAnchor?: string;
  sourceMerchant?: string;
  suggestion?: Suggestion;
  rememberMerchant?: boolean;
  excluded?: boolean;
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
  savedPdfVersion?: number;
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
export { normalize } from "./statement-text.js";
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
  categorize = createCategorizer(data),
): ReviewRow {
  const suggestion = categorize(row, accountId);
  const base: ReviewRow = {
    ...row,
    sourceDate: row.date,
    sourceMerchant: row.merchant,
    merchant: (suggestion.merchant || row.merchant).slice(0, 80),
    accountId,
    type:
      row.source &&
      suggestion.type &&
      allowedStatementTypes(row).includes(suggestion.type)
        ? suggestion.type
        : "",
    classStatus: "Needs review",
    categoryId: "",
    subcategoryId: "",
    eventId: "",
    counterpartId: "",
    originalId: "",
    selected: false,
    keepSeparate: false,
  };
  if (suggestion.categoryId && suggestion.type) {
    const matched =
      suggestion.source === "User merchant rule" &&
      !suggestion.reviewRequired &&
      !row.corrected &&
      !row.warnings?.length;
    return {
      ...base,
      suggestion,
      type: suggestion.type,
      categoryId: suggestion.categoryId,
      subcategoryId: suggestion.subcategoryId ?? "",
      classStatus: matched ? "Matched rule" : "Suggested category",
      selected: matched,
    };
  }
  if (
    row.direction === "debit" &&
    /\b(parking|purchase|merchant)\b/u.test(normalize(row.description)) &&
    suggestion.reason ===
      "Choose the transaction type and category after checking the source."
  )
    return {
      ...base,
      suggestion,
      type: "expense",
      categoryId: UNCATEGORIZED,
      classStatus: "Uncategorized",
    };
  return { ...base, suggestion };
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
  if (
    /\b(?:loan (?:repayment|disbursement|emi)|principal repayment|emi (?:payment|instalment)|event contribution|contribution receipt)\b/u.test(
      description,
    )
  )
    return [];
  if (
    /\b(credit card (?:repayment|payment|bill pay)|own account|internal transfer|self transfer|cash withdrawal|cash deposit|atm withdrawal)\b/.test(
      description,
    )
  )
    return ["transfer"];
  if (row.direction === "credit" && /\brefund\b/.test(description))
    return ["refund"];
  return row.direction === "debit"
    ? ["expense", "transfer"]
    : ["income", "transfer", "refund"];
}

export function duplicateChecker(
  context: StatementContext,
  data: Dataset,
  peers: ReviewRow[] = [],
) {
  const receipts = new Map<string, { id: string; order: number }>();
  let order = 0;
  for (const batch of data.importBatches) {
    if (batch.undoneAt) continue;
    for (const receipt of batch.receipts) {
      const match = { id: receipt.id, order: order++ };
      if (!receipts.has(receipt.key)) receipts.set(receipt.key, match);
      if (receipt.referenceKey && !receipts.has(receipt.referenceKey))
        receipts.set(receipt.referenceKey, match);
    }
  }
  const sameInstitution = data.accounts.some(
    ({ id, institution }) =>
      id === context.accountId &&
      institution &&
      normalize(institution) === normalize(context.institution),
  );
  const banks = new Map<string, string>();
  const amounts = new Map<number, Transaction[]>();
  const byId = new Map<string, ReviewRow[]>();
  const byReference = new Map<string, ReviewRow[]>();
  const byMovement = new Map<string, ReviewRow[]>();
  function addTo<Key, Value>(map: Map<Key, Value[]>, key: Key, value: Value) {
    const entries = map.get(key);
    if (entries) entries.push(value);
    else map.set(key, [value]);
  }
  const movement = (row: ReviewRow) =>
    JSON.stringify([row.accountId, row.date, row.amount]);
  for (const row of peers) {
    addTo(byId, row.rowId, row);
    if (row.reference)
      addTo(byReference, normalizeReference(row.reference), row);
    addTo(byMovement, movement(row), row);
  }
  function add(item: Transaction) {
    addTo(amounts, item.amountInPaise, item);
    if (
      sameInstitution &&
      item.accountId === context.accountId &&
      item.source === "statement"
    ) {
      const ref = normalizeReference(item.externalId ?? "");
      if (!banks.has(ref)) banks.set(ref, item.id);
    }
  }
  for (const item of data.transactions) add(item);
  function check(row: ReviewRow): Duplicate {
    const identity = sourceIdentity(row, context);
    const reference = row.reference
      ? normalizeReference(row.reference)
      : undefined;
    const description = normalize(row.description);
    const merchant = normalize(row.sourceMerchant ?? row.merchant);
    const source = receipts.get(identity.key);
    const linked = identity.referenceKey
      ? receipts.get(identity.referenceKey)
      : undefined;
    const receipt =
      source && linked
        ? source.order < linked.order
          ? source
          : linked
        : (source ?? linked);
    if (receipt)
      return {
        status: "Confirmed",
        explanation:
          "This source row or bank reference was previously imported.",
        matchId: receipt.id,
      };
    if (byId.get(row.rowId)?.some((peer) => peer !== row))
      return {
        status: "Confirmed",
        explanation: "Repeated source identity within this statement.",
      };
    const referencePeers =
      reference === undefined ? [] : (byReference.get(reference) ?? []);
    const repeatedReference =
      referencePeers.length > 1 &&
      referencePeers.every(
        (peer) =>
          peer.date === row.date &&
          peer.amount === row.amount &&
          peer.direction === row.direction &&
          normalize(peer.description) === description,
      );
    if (repeatedReference && referencePeers[0]?.rowId !== row.rowId)
      return {
        status: "Confirmed",
        explanation:
          "An earlier source row has the same bank reference and financial movement.",
      };
    const bankId = reference === undefined ? undefined : banks.get(reference);
    if (bankId)
      return {
        status: "Confirmed",
        explanation:
          "Bank reference already exists for this account and institution.",
        matchId: bankId,
      };
    let possible: Duplicate | undefined =
      referencePeers.length > 1 && !repeatedReference
        ? {
            status: "Possible",
            explanation:
              "This bank reference appears on different movements. Verify the original; only one row can use the reference.",
          }
        : undefined;
    for (const item of amounts.get(row.amount) ?? []) {
      if (!affectsAccount(item, row.accountId)) continue;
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
    const similar = byMovement
      .get(movement(row))
      ?.some(
        (peer) =>
          peer !== row &&
          !(
            repeatedReference &&
            reference !== undefined &&
            peer.reference &&
            normalizeReference(peer.reference) === reference
          ) &&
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
  return { check, add };
}

export function duplicateStatus(
  row: ReviewRow,
  context: StatementContext,
  data: Dataset,
  peers: ReviewRow[] = [],
) {
  return duplicateChecker(context, data, peers).check(row);
}

export function postingAccountIssue(
  account: Account | undefined,
  date: string,
) {
  if (!account || account.archived)
    return "The selected posting account is unavailable. Choose an active destination account.";
  if (date && date < account.openingDate)
    return (
      statementAccountLabel(account) +
      " has an opening balance date of " +
      dayLabel(account.openingDate) +
      ". This transaction posts on " +
      dayLabel(date) +
      "."
    );
  return "";
}

export function rowIssue(row: ReviewRow, data: Dataset): string {
  if (!allowedStatementTypes(row).length)
    return "Use the loan or event contribution workflow to record this movement, then leave this candidate unselected.";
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
  const account = data.accounts.find(({ id }) => id === row.accountId);
  const accountIssue = postingAccountIssue(account, row.date);
  if (accountIssue) return accountIssue;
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
  const categorize = createCategorizer(data);
  const rows = extraction.rows.map((row) =>
    classify(row, spec.accountId, data, categorize),
  );
  const { check } = duplicateChecker(context, data, rows);
  return {
    context,
    rows: rows.map((row) => ({
      ...row,
      selected:
        row.selected && check(row).status === "Unique" && !rowIssue(row, data),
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
    description:
      row.corrected &&
      row.raw?.description?.trim() &&
      row.raw.description.length <= 500
        ? row.raw.description
        : row.description,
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
