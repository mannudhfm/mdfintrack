import { createHash } from "node:crypto";
import { Prisma } from "../generated/prisma/client.js";
import {
  codec,
  rows,
  syncRows,
  coreStages,
  workspacePrefs,
  decode,
  ledger,
  type Row,
  type Tx,
} from "./rows.js";
import type { Dataset, Transaction } from "./domain.js";

const summary = { id: "id", name: "name" };
const archived = { ...summary, archived: "archived" };
const categorization = {
  categoryId: "category_id",
  subcategoryId: "subcategory_id",
};
const event = codec(
  "event",
  {
    ...archived,
    type: "kind",
    status: "status",
    description: "description",
    notes: "notes",
    location: "location",
    color: "color",
    icon: "icon",
    start: "start_date",
    end: "end_date",
    budget: "budget",
  },
  { dates: ["start", "end"], nullable: ["budget"] },
);
const allocation = codec("event_allocation", {
  id: "id",
  eventId: "event_id",
  label: "label",
  ...categorization,
  amount: "amount",
  archived: "archived",
});
const vendor = codec(
  "vendor",
  {
    ...summary,
    eventId: "event_id",
    service: "service",
    categoryId: "category_id",
    agreed: "agreed",
    contact: "contact",
    due: "due_date",
    notes: "notes",
    cancelled: "cancelled",
  },
  { dates: ["due"] },
);
const contribution = codec("contribution", {
  ...summary,
  eventId: "event_id",
  promised: "promised",
  notes: "notes",
  cancelled: "cancelled",
});
const rule = codec("merchant_rule", {
  id: "id",
  match: "match_text",
  mode: "mode",
  direction: "direction",
  accountId: "account_id",
  ...categorization,
  categoryKind: "category_kind",
  priority: "priority",
  active: "active",
});
const batch = codec("import_batch", {
  ...summary,
  statementKey: "statement_key",
  institution: "institution",
  accountId: "account_id",
  period: "period",
  statementType: "statement_type",
  importedAt: "imported_at",
  undoneAt: "undone_at",
  extracted: "extracted",
  skippedDuplicates: "skipped_duplicates",
});
export const receipt = codec(
  "import_row",
  {
    id: "id",
    batchId: "batch_id",
    historic: "historical_transaction_id",
    transactionId: "transaction_id",
    sourceRow: "source_row_id",
    reference: "source_reference",
    description: "source_description",
    originalDate: "original_date",
    direction: "direction",
    fingerprint: "fingerprint",
    key: "identity_key",
    hash: "identity_hash",
    referenceKey: "reference_key",
    referenceHash: "reference_hash",
    revision: "transaction_revision",
  },
  { dates: ["originalDate"], bytes: ["hash", "referenceHash"] },
);
const budget = codec(
  "monthly_budget",
  { month: "month", amount: "amount", warning: "warning" },
  { key: ["month"] },
);
const categoryBudget = codec("category_budget", {
  id: "id",
  month: "month",
  ...categorization,
  amount: "amount",
});
const recurring = codec(
  "recurring_item",
  {
    ...summary,
    merchant: "merchant",
    description: "description",
    notes: "notes",
    amount: "amount",
    variable: "variable",
    ...categorization,
    accountId: "account_id",
    paymentMethod: "payment_method",
    frequency: "frequency",
    interval: "interval_days",
    start: "start_date",
    firstDue: "first_due",
    anchor: "anchor_date",
    end: "end_date",
    reminderDays: "reminder_days",
    status: "status",
    subscription: "subscription",
  },
  { dates: ["start", "firstDue", "anchor", "end"] },
);
const occurrence = codec(
  "recurring_occurrence",
  {
    id: "id",
    itemId: "item_id",
    scheduled: "scheduled_date",
    due: "due_date",
    skipped: "skipped",
    transactionId: "transaction_id",
  },
  { dates: ["scheduled", "due"] },
);
const goal = codec(
  "savings_goal",
  {
    ...summary,
    type: "kind",
    amount: "amount",
    target: "target_date",
    start: "start_date",
    linkedAccountId: "linked_account_id",
    priority: "priority",
    color: "color",
    icon: "icon",
    notes: "notes",
    status: "status",
  },
  { dates: ["start", "target"] },
);
const savings = codec(
  "savings_allocation",
  {
    id: "id",
    goalId: "goal_id",
    accountId: "account_id",
    amount: "amount",
    kind: "kind",
    transferId: "transfer_id",
    date: "posting_date",
    notes: "notes",
  },
  { dates: ["date"] },
);
const loan = codec(
  "loan",
  {
    ...summary,
    type: "kind",
    lender: "lender",
    principal: "principal",
    liabilityId: "liability_id",
    annualBps: "annual_bps",
    rateType: "rate_type",
    start: "start_date",
    months: "months",
    emi: "emi",
    firstDue: "first_due",
    accountId: "account_id",
    processingFee: "processing_fee",
    notes: "notes",
    status: "status",
  },
  { dates: ["start", "firstDue"] },
);
const payment = codec(
  "loan_payment",
  {
    id: "id",
    loanId: "loan_id",
    date: "posting_date",
    due: "due_date",
    kind: "kind",
    matchedExpense: "matched_expense",
  },
  { dates: ["date", "due"] },
);
const leg = codec(
  "loan_payment_leg",
  {
    paymentId: "payment_id",
    transactionId: "transaction_id",
    date: "posting_date",
    kind: "kind",
    transactionKind: "transaction_kind",
  },
  { dates: ["date"], key: ["paymentId", "kind"] },
);

function attachStatement(
  tx: Row,
  link: Row | undefined,
  parent: Row | undefined,
) {
  return parent && link
    ? {
        ...tx,
        statement: {
          batchId: parent.id,
          accountId: parent.accountId,
          institution: parent.institution,
          statementKey: parent.statementKey,
          rowId: link.sourceRow,
          reference: link.reference,
          description: link.description,
          originalDate: link.originalDate,
          direction: link.direction,
          fingerprint: link.fingerprint,
          importedAt: parent.importedAt,
        },
      }
    : tx;
}

export async function advancedRows(
  tx: Tx,
  workspace: string,
  transactions: Row[],
  includeReceipts = true,
) {
  const all = await Promise.all(
    [
      event,
      allocation,
      vendor,
      contribution,
      rule,
      batch,
      receipt,
      budget,
      categoryBudget,
      recurring,
      occurrence,
      goal,
      savings,
      loan,
      payment,
      leg,
    ].map((spec) =>
      spec === receipt && !includeReceipts
        ? Promise.resolve([])
        : rows(tx, workspace, spec),
    ),
  );
  const [
    events,
    allocations,
    vendors,
    contributions,
    merchantRules,
    batches,
    receipts,
    budgets,
    categoryBudgets,
    recurringItems,
    occurrences,
    goals,
    savingsRows,
    loans,
    payments,
    legs,
  ] = all as [
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
    Row[],
  ];
  const byBatch = new Map(batches.map((row) => [row.id, row]));
  const byTransaction = new Map(
    receipts.map((row) => [row.transactionId, row]),
  );
  const grouped = new Map<unknown, Row[]>();
  for (const row of receipts) {
    const group = grouped.get(row.batchId) ?? [];
    group.push({
      id: row.historic,
      fingerprint: row.fingerprint,
      key: row.key,
      referenceKey: row.referenceKey,
      snapshot: String(row.revision),
    });
    grouped.set(row.batchId, group);
  }
  const legsByPayment = new Map<unknown, Row>();
  for (const row of legs) {
    const group = legsByPayment.get(row.paymentId) ?? {};
    group[String(row.kind) + "Id"] = row.transactionId;
    legsByPayment.set(row.paymentId, group);
  }
  return {
    transactions: transactions.map((tx) => {
      const link = byTransaction.get(tx.id);
      return attachStatement(tx, link, byBatch.get(link?.batchId));
    }),
    events,
    allocations,
    vendors,
    contributions,
    merchantRules,
    importBatches: batches.map((row) => ({
      ...row,
      receipts: grouped.get(row.id) ?? [],
    })),
    planning: {
      budgets,
      categoryBudgets,
      recurring: recurringItems,
      occurrences,
      goals,
      savings: savingsRows,
      loans,
      loanPayments: payments.map((row) => ({
        ...row,
        ...legsByPayment.get(row.id),
      })),
    },
    receipts,
  };
}
export async function ledgerPageRows(tx: Tx, workspace: string, raw: Row[]) {
  const decoded = raw.map((row) => decode(ledger, row));
  const ids = decoded
    .filter((row) => row.source === "statement_import")
    .map((row) => String(row.id));
  if (!ids.length) return decoded;
  const results = await tx.$queryRaw<{ r: Row; b: Row }[]>`
    SELECT to_jsonb(r) AS r, to_jsonb(b) AS b FROM import_row r JOIN import_batch b
    ON b.workspace_id=r.workspace_id AND b.id=r.batch_id
    WHERE r.workspace_id=${workspace}::uuid AND r.transaction_id IN (${Prisma.join(ids)})
  `;
  const indexed = new Map(
    results.map((result) => [result.r.transaction_id, result]),
  );
  return decoded.map((tx) => {
    const match = indexed.get(tx.id);
    return match
      ? attachStatement(
          tx,
          decode(receipt, {
            ...match.r,
            identity_hash: null,
            reference_hash: null,
          }),
          decode(batch, {
            ...match.b,
            imported_at: new Date(String(match.b.imported_at)),
          }),
        )
      : tx;
  });
}
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
function receiptRows(data: Dataset, existing: readonly Row[]) {
  const old = new Map(existing.map((row) => [row.id, row]));
  const ledger = new Map(data.transactions.map((row) => [row.id, row]));
  return data.importBatches.flatMap((batch) =>
    batch.receipts.map((row) => {
      const tx = ledger.get(row.id),
        source = tx?.statement,
        prior = old.get(row.id);
      return {
        id: row.id,
        batchId: batch.id,
        historic: row.id,
        transactionId: tx?.id,
        sourceRow: source?.rowId ?? prior?.sourceRow ?? row.id,
        reference: source?.reference ?? prior?.reference,
        description: source?.description ?? prior?.description ?? "",
        originalDate: source?.originalDate ?? prior?.originalDate,
        direction: source?.direction ?? prior?.direction ?? "debit",
        fingerprint: row.fingerprint,
        key: row.key,
        hash: digest(row.key),
        referenceKey: row.referenceKey,
        referenceHash: row.referenceKey ? digest(row.referenceKey) : undefined,
        revision: Number(row.snapshot),
      };
    }),
  );
}
function loanLegRows(data: Dataset) {
  const byId = new Map<string, Transaction>(
    data.transactions.map((tx) => [tx.id, tx]),
  );
  return data.planning.loanPayments.flatMap((row) =>
    [
      ["principal", row.principalId],
      ["interest", row.interestId],
      ["fee", row.feeId],
    ].flatMap(([kind, id]) =>
      id
        ? [
            {
              paymentId: row.id,
              transactionId: id,
              date: row.date,
              kind,
              transactionKind: byId.get(id)?.type,
            },
          ]
        : [],
    ),
  );
}
const beforeLedger = [
  ...coreStages.filter((part) => part.spec !== ledger),
  { spec: event, pick: (data: Dataset) => data.events },
  { spec: allocation, pick: (data: Dataset) => data.allocations },
  { spec: vendor, pick: (data: Dataset) => data.vendors },
  { spec: contribution, pick: (data: Dataset) => data.contributions },
  {
    spec: rule,
    pick: (data: Dataset) =>
      data.merchantRules.map((row) => ({
        ...row,
        categoryKind: row.direction === "debit" ? "expense" : "income",
      })),
  },
  { spec: budget, pick: (data: Dataset) => data.planning.budgets },
  {
    spec: categoryBudget,
    pick: (data: Dataset) => data.planning.categoryBudgets,
  },
  { spec: recurring, pick: (data: Dataset) => data.planning.recurring },
  { spec: goal, pick: (data: Dataset) => data.planning.goals },
  { spec: loan, pick: (data: Dataset) => data.planning.loans },
  { spec: payment, pick: (data: Dataset) => data.planning.loanPayments },
  { spec: batch, pick: (data: Dataset) => data.importBatches },
  { spec: ledger, pick: (data: Dataset) => data.transactions },
];
type Snapshot = { data: Dataset; month?: string; receipts: Row[] };
export async function persistDataset(
  tx: Tx,
  workspace: string,
  previous: Snapshot,
  next: Dataset,
  selectedMonth?: string | null,
  receiptSources: readonly Row[] = [],
) {
  const before = previous.data;
  // Detach old compound references before replacing their ledger rows.
  const edges = [
    {
      spec: receipt,
      old: previous.receipts,
      next: receiptRows(next, [...previous.receipts, ...receiptSources]),
      binding: ["transactionId"],
    },
    {
      spec: occurrence,
      old: before.planning.occurrences,
      next: next.planning.occurrences,
      binding: ["transactionId"],
    },
    {
      spec: savings,
      old: before.planning.savings,
      next: next.planning.savings,
      binding: ["transferId"],
    },
    {
      spec: leg,
      old: loanLegRows(before),
      next: loanLegRows(next),
      binding: ["transactionId", "date", "transactionKind"],
    },
  ].map((edge) => {
    const key = (value: object) =>
      JSON.stringify(edge.spec.key.map((part) => (value as Row)[part]));
    const desired = new Map(edge.next.map((row) => [key(row), row as Row]));
    const keep = edge.old.filter((row) => {
      const target = desired.get(key(row));
      return (
        target &&
        edge.binding.every(
          (binding) => target[binding] === (row as Row)[binding],
        )
      );
    });
    return { ...edge, keep };
  });
  for (const edge of edges)
    await syncRows(tx, workspace, edge.spec, edge.old, edge.keep, "delete");
  for (const stage of [...beforeLedger].reverse())
    await syncRows(
      tx,
      workspace,
      stage.spec,
      stage.pick(before),
      stage.pick(next),
      "delete",
    );
  for (const stage of beforeLedger)
    await syncRows(
      tx,
      workspace,
      stage.spec,
      stage.pick(before),
      stage.pick(next),
      "upsert",
    );
  for (const edge of edges)
    await syncRows(tx, workspace, edge.spec, edge.keep, edge.next, "upsert");
  const pref = (data: Dataset, month?: string | null) => ({
    ...data.planning.preferences,
    ...data.planning.preferences.reminders,
    month,
  });
  await syncRows(
    tx,
    workspace,
    workspacePrefs,
    [pref(before, previous.month)],
    [pref(next, selectedMonth === undefined ? previous.month : selectedMonth)],
    "upsert",
  );
}
