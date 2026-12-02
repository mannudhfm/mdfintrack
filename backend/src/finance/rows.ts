import { Prisma } from "../generated/prisma/client.js";
import { paiseNumber, MAX_SAFE_PAISE } from "../domain/money.js";
import type { Dataset } from "./domain.js";

export type Tx = Prisma.TransactionClient;
export type Row = Record<string, unknown>;
type Codec = {
  table: string;
  fields: Record<string, string>;
  key: string[];
  dates: string[];
  nullable: string[];
  bytes: string[];
};
const identifiers = /^[a-z][a-z_]*$/;
function ident(name: string) {
  if (!identifiers.test(name))
    throw new Error("Invalid internal database identifier.");
  return Prisma.raw('"' + name + '"');
}
export function codec(
  table: string,
  fields: Record<string, string>,
  options: {
    key?: string[];
    dates?: string[];
    nullable?: string[];
    bytes?: string[];
  } = {},
): Codec {
  return {
    table,
    fields,
    key: options.key ?? ["id"],
    dates: options.dates ?? [],
    nullable: options.nullable ?? [],
    bytes: options.bytes ?? [],
  };
}
export function decode(spec: Codec, row: Row): Row {
  return Object.fromEntries(
    Object.entries(spec.fields).flatMap<[string, unknown]>(([api, db]) => {
      const value = row[db];
      if (value == null)
        return spec.nullable.includes(api) ? [[api, null]] : [];
      if (typeof value === "bigint") return [[api, paiseNumber(value)]];
      if (value instanceof Date) {
        const iso = value.toISOString();
        return [
          [
            api,
            api === "month" || api === "period"
              ? iso.slice(0, 7)
              : spec.dates.includes(api)
                ? iso.slice(0, 10)
                : iso,
          ],
        ];
      }
      if (spec.bytes.includes(api))
        return [[api, Buffer.from(value as Uint8Array).toString("hex")]];
      return [[api, value]];
    }),
  );
}
function encode(spec: Codec, row: Row): Row {
  return Object.fromEntries(
    Object.entries(spec.fields).map(([api, db]) => {
      const value = row[api];
      if ((api === "month" || api === "period") && value)
        return [db, String(value) + "-01"];
      if (api === "editRevision") return [db, value ?? 0];
      if (spec.bytes.includes(api) && value) return [db, "\\x" + String(value)];
      return [db, value ?? null];
    }),
  );
}
export async function rows(tx: Tx, workspace: string, spec: Codec) {
  return (
    await tx.$queryRaw<
      Row[]
    >`SELECT * FROM ${ident(spec.table)} WHERE workspace_id=${workspace}::uuid`
  ).map((row) => decode(spec, row));
}
const rowKey = (spec: Codec, row: Row) =>
  JSON.stringify(spec.key.map((key) => row[key]));

function* batches(spec: Codec, values: Row[], deleting: boolean) {
  // Keep refunds and originals in separate statements in dependency order.
  const groups =
    spec.table === "ledger_transaction"
      ? [deleting, !deleting].map((refund) =>
          values.filter((row) => (row.kind === "refund") === refund),
        )
      : [values];
  for (const group of groups)
    for (let start = 0; start < group.length; start += 500)
      yield JSON.stringify(group.slice(start, start + 500));
}

export async function syncRows(
  tx: Tx,
  workspace: string,
  spec: Codec,
  before: readonly object[],
  after: readonly object[],
  operation: "delete" | "upsert",
) {
  const current = new Map(
    before.map((row) => [rowKey(spec, row as Row), row as Row]),
  );
  const desired = new Map(
    after.map((row) => [rowKey(spec, row as Row), row as Row]),
  );
  const table = ident(spec.table);
  if (operation === "delete") {
    const removed = [...current]
      .filter(([key]) => !desired.has(key))
      .map(([, row]) => encode(spec, row));
    const conditions = spec.key.map((key) => {
      const column = ident(spec.fields[key]!);
      return Prisma.sql`target.${column}=old.${column}`;
    });
    const match = conditions.length
      ? Prisma.sql`AND ${Prisma.join(conditions, " AND ")}`
      : Prisma.empty;
    for (const batch of batches(spec, removed, true))
      await tx.$executeRaw`
        DELETE FROM ${table} AS target
        USING jsonb_populate_recordset(NULL::${table},${batch}::jsonb) AS old
        WHERE target.workspace_id=${workspace}::uuid ${match}
      `;
    return;
  }
  const keys = ["workspace_id", ...spec.key.map((key) => spec.fields[key]!)];
  const fields = Object.values(spec.fields);
  const columns = Prisma.join(fields.map(ident));
  const set = fields
    .filter((field) => !keys.includes(field))
    .map((field) => Prisma.sql`${ident(field)}=EXCLUDED.${ident(field)}`);
  const target = Prisma.join(keys.map(ident));
  const update = set.length
    ? Prisma.sql`DO UPDATE SET ${Prisma.join(set)}`
    : Prisma.sql`DO NOTHING`;
  const changed: Row[] = [];
  for (const [key, row] of desired) {
    const previous = current.get(key);
    const values = encode(spec, row);
    if (
      previous &&
      JSON.stringify(encode(spec, previous)) === JSON.stringify(values)
    )
      continue;
    changed.push(values);
  }
  for (const batch of batches(spec, changed, false))
    await tx.$executeRaw`
      INSERT INTO ${table} (workspace_id,${columns})
      SELECT ${workspace}::uuid,${columns}
      FROM jsonb_populate_recordset(NULL::${table},${batch}::jsonb)
      ON CONFLICT (${target}) ${update}
    `;
}
export const workspaceRevision = (value: bigint) =>
  paiseNumber(value, MAX_SAFE_PAISE);

const identity = { id: "id", name: "name", archived: "archived" };
export const account = codec(
  "account",
  {
    ...identity,
    type: "kind",
    institution: "institution",
    openingBalance: "opening_balance",
    openingDate: "opening_date",
    lastFour: "last_four",
    color: "color",
    icon: "icon",
    notes: "notes",
    creditLimit: "credit_limit",
    billingDay: "billing_day",
    dueDay: "due_day",
  },
  { dates: ["openingDate"] },
);
export const category = codec("category", {
  ...identity,
  type: "kind",
  description: "description",
  color: "color",
  icon: "icon",
});
const subcategory = codec(
  "subcategory",
  { ...identity, categoryId: "category_id" },
  { key: ["categoryId", "id"] },
);
export const ledger = codec(
  "ledger_transaction",
  {
    id: "id",
    type: "kind",
    amountInPaise: "amount_in_paise",
    date: "posting_date",
    accountId: "account_id",
    destinationAccountId: "destination_account_id",
    originalTransactionId: "original_transaction_id",
    categoryId: "category_id",
    subcategoryId: "subcategory_id",
    eventId: "event_id",
    vendorId: "vendor_id",
    allocationId: "allocation_id",
    contributionId: "contribution_id",
    expenseClassification: "classification",
    merchant: "merchant",
    description: "description",
    notes: "notes",
    paymentMethod: "payment_method",
    source: "source",
    externalId: "external_id",
    editRevision: "edit_revision",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
  { dates: ["date"] },
);
export const workspacePrefs = codec(
  "workspace_preference",
  {
    month: "selected_month",
    currency: "currency_display",
    dateFormat: "date_format",
    yearStart: "year_start",
    defaultAccount: "default_account_id",
    pageSize: "page_size",
    reportPeriod: "report_period",
    budgetWarning: "budget_warning",
    budgets: "remind_budgets",
    recurring: "remind_recurring",
    overdue: "remind_overdue",
    emi: "remind_emi",
    goals: "remind_goals",
  },
  { key: [] },
);

export function categoryRows(data: Dataset) {
  return data.categories.flatMap((item) =>
    item.subcategories.map((sub) => ({ ...sub, categoryId: item.id })),
  );
}
export const coreStages = [
  { spec: account, pick: (data: Dataset) => data.accounts },
  { spec: category, pick: (data: Dataset) => data.categories },
  { spec: subcategory, pick: categoryRows },
  { spec: ledger, pick: (data: Dataset) => data.transactions },
];

export async function coreRows(
  tx: Tx,
  workspace: string,
  includeLedger = true,
) {
  const [accounts, cats, subs, transactions, preferences] = await Promise.all(
    [account, category, subcategory, ledger, workspacePrefs].map((spec) =>
      spec === ledger && !includeLedger
        ? Promise.resolve([])
        : rows(tx, workspace, spec),
    ),
  );
  return {
    accounts,
    categories: cats!.map((cat) => ({
      ...cat,
      subcategories: subs!.filter((sub) => sub.categoryId === cat.id),
    })),
    transactions,
    preferences: preferences![0],
  };
}
