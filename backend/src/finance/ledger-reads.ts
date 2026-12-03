import { Prisma } from "../generated/prisma/client.js";
import { paiseNumber } from "../domain/money.js";
import { accountSchema, type DateRange, type Transaction } from "./domain.js";
import { account, decode, ledger, rows, type Row, type Tx } from "./rows.js";

export function reportLedgerSql(
  workspace: string,
  ranges: readonly DateRange[],
  loans = false,
  events: readonly string[] = [],
) {
  const conditions = ranges.map(
    ({ from, to }) =>
      Prisma.sql`t.posting_date BETWEEN ${from}::date AND ${to}::date`,
  );
  if (loans)
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM account a
      WHERE a.workspace_id=t.workspace_id AND a.kind='loan'
        AND a.id IN (t.account_id,t.destination_account_id)
    )`);
  if (events.length) {
    const ids = Prisma.join(events);
    conditions.push(Prisma.sql`(t.event_id IN (${ids}) OR (
      t.original_transaction_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM ledger_transaction original
        WHERE original.workspace_id=t.workspace_id AND original.id=t.original_transaction_id
          AND original.event_id IN (${ids})
      )
    ))`);
  }
  return Prisma.sql`
    WITH selected AS MATERIALIZED (
      SELECT t.* FROM ledger_transaction t
      WHERE t.workspace_id=${workspace}::uuid AND (${Prisma.join(conditions, " OR ")})
    )
    SELECT * FROM selected
    UNION ALL
    SELECT original.* FROM ledger_transaction original
    JOIN (
      SELECT DISTINCT original_transaction_id FROM selected
      WHERE original_transaction_id IS NOT NULL
    ) needed ON needed.original_transaction_id=original.id
    WHERE original.workspace_id=${workspace}::uuid
      AND NOT EXISTS (SELECT 1 FROM selected WHERE selected.id=original.id)
  `;
}

/** Load posting windows and any original expense needed to attribute refunds. */
export async function reportLedger(
  tx: Tx,
  workspace: string,
  ranges: readonly DateRange[],
  loans = false,
  events: readonly string[] = [],
) {
  const matched = await tx.$queryRaw<Row[]>(
    reportLedgerSql(workspace, ranges, loans, events),
  );
  return matched.map((row) => decode(ledger, row) as Transaction);
}

/** Aggregate ledger movements once and join them to validated account openings. */
export async function accountPositions(tx: Tx, workspace: string) {
  const accounts = (await rows(tx, workspace, account)).map((row) =>
    accountSchema.parse(row),
  );
  const totals = await tx.$queryRaw<
    { id: string; inflows: string; outflows: string; count: number }[]
  >`
    SELECT id, COALESCE(SUM(amount) FILTER (WHERE incoming), 0)::text inflows,
      COALESCE(SUM(amount) FILTER (WHERE NOT incoming), 0)::text outflows,
      COUNT(*)::integer count
    FROM (
      SELECT account_id id, amount_in_paise amount, kind IN ('income','refund') incoming
      FROM ledger_transaction WHERE workspace_id=${workspace}::uuid
      UNION ALL
      SELECT destination_account_id id, amount_in_paise amount, true incoming
      FROM ledger_transaction WHERE workspace_id=${workspace}::uuid
        AND destination_account_id IS NOT NULL
    ) movements
    GROUP BY id
  `;
  const positions = new Map(totals.map((row) => [row.id, row]));
  return accounts.map((account) => {
    const actual = positions.get(account.id);
    const inflows = paiseNumber(actual?.inflows ?? "0");
    const outflows = paiseNumber(actual?.outflows ?? "0");
    const liability = account.type === "credit" || account.type === "loan";
    const position =
      (liability ? -account.openingBalance : account.openingBalance) +
      inflows -
      outflows;
    return {
      account,
      balance: {
        position,
        inflows,
        outflows,
        count: actual?.count ?? 0,
        outstanding: liability ? Math.max(0, -position) : 0,
      },
    };
  });
}
