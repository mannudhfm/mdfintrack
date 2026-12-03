import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { reportLedgerSql } from "../../src/finance/ledger-reads.js";
import { monthRange } from "../../src/finance/domain.js";
import { parseBackup } from "../../../frontend/src/features/planning/backup.js";
import { createApiFixture, origin } from "../support/api.js";
import { api, asset, expense, write, type Member } from "../support/finance.js";

const scale = process.argv.slice(2).map(Number);
const sizes = scale.length ? scale : [1_000, 10_000, 50_000, 100_000];
if (sizes.some((size) => !Number.isInteger(size) || size < 1 || size > 100_000))
  throw new Error("Use integer ledger sizes from 1 to 100000.");

type Reply = {
  status: number;
  text: string;
  body: { revision: number; data: { fingerprint: string } };
};
function records(value: unknown) {
  const { data, month, receiptSources } = parseBackup(value);
  return {
    month,
    receiptSources,
    data: {
      ...data,
      transactions: data.transactions.sort((a, b) => a.id.localeCompare(b.id)),
    },
  };
}
async function measure(
  size: number,
  operation: string,
  send: () => PromiseLike<Reply>,
  samples = 1,
) {
  const durations = [];
  let reply: Reply | undefined;
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    reply = await send();
    durations.push(Number((performance.now() - start).toFixed(1)));
  }
  assert(reply);
  durations.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      size,
      operation,
      status: reply.status,
      medianMs: durations[Math.floor(durations.length / 2)],
      p95Ms: durations[Math.ceil(durations.length * 0.95) - 1],
      bytes: Buffer.byteLength(reply.text),
      samples,
    }),
  );
  return reply;
}

async function review(
  user: Member,
  mode: "migrate" | "restore",
  backup: unknown,
) {
  return user.agent
    .post(api + "/workspace/data/preview")
    .set("Origin", origin)
    .set("X-CSRF-Token", user.csrf)
    .send({ mode, backup });
}
const reads = {
  dashboard: "/dashboard?month=2026-11",
  page: "/transactions?page=1&pageSize=25",
  search: "/transactions?search=market-4&month=2026-11&pageSize=25",
  accountHistory: "/accounts/benchmark-cash/transactions?pageSize=25",
  accounts: "/accounts",
  monthly: "/reports/monthly-expenses?month=2026-11",
  reports: "/reports?type=Income%20and%20expenses&month=2026-11",
  projection: "/workspace/view",
  references: "/workspace/view?ledger=omit",
  reminders: "/reminders",
  settings: "/settings",
  backup: "/workspace/data/backup",
};

for (const size of sizes) {
  const fixture = createApiFixture();
  try {
    await fixture.verify();
    const member = await fixture.register();
    const { workspaceId } = member.user;
    await write(member, "post", "/accounts", {
      ...asset("benchmark-cash", 1_000_000_000),
      openingDate: "2025-01-01",
    }).expect(201);
    // Seed one verified synthetic workspace using bounded paise and date-only rows.
    await fixture.db.pool.query(
      `INSERT INTO ledger_transaction
        (workspace_id,id,kind,amount_in_paise,posting_date,account_id,category_id,classification,merchant,payment_method)
       SELECT $1,'bench-'||g,'expense',1000+(g % 5000),
        DATE '2026-11-30'-(g % 365),'benchmark-cash','category-food-groceries','essential',
        'Market-'||(g % 50),'UPI' FROM generate_series(1,$2::integer) g`,
      [workspaceId, size],
    );
    const storage = await fixture.db.pool.query(
      `SELECT pg_database_size(current_database())::text AS database_bytes,
              pg_total_relation_size('ledger_transaction')::text AS ledger_relation_bytes`,
    );
    console.log(
      JSON.stringify({ size, operation: "storage", ...storage.rows[0] }),
    );
    let backup: Reply | undefined;
    for (const [name, path] of Object.entries(reads)) {
      const send = () => member.agent.get(api + path);
      await send();
      const result = await measure(size, name, send, 3);
      assert.equal(result.status, 200, name);
      if (name === "backup") backup = result;
    }
    await measure(size, "postExpense", () =>
      write(
        member,
        "post",
        "/transactions",
        expense("benchmark-write", 50_000, "benchmark-cash"),
        1,
      ).expect(201),
    );
    assert(backup);
    if (Buffer.byteLength(backup.text) <= 10 * 1024 * 1024) {
      const destination = await fixture.register();
      const migrated = await measure(size, "migrationPreview", () =>
        review(destination, "migrate", backup.body.data),
      );
      assert.equal(migrated.status, 200);
      await measure(size, "migrationApply", () =>
        write(
          destination,
          "post",
          "/workspace/data/migrate",
          {
            backup: backup.body.data,
            fingerprint: migrated.body.data.fingerprint,
          },
          migrated.body.revision,
        ).expect(200),
      );
      const restored = await measure(size, "restorePreview", () =>
        review(member, "restore", backup.body.data),
      );
      assert.equal(restored.status, 200);
      await measure(size, "restoreApply", () =>
        write(
          member,
          "post",
          "/workspace/data/restore",
          {
            backup: backup.body.data,
            fingerprint: restored.body.data.fingerprint,
          },
          restored.body.revision,
        ).expect(200),
      );
      const projected = async (user: Member) => {
        const result = await user.agent.get(api + reads.backup).expect(200);
        return records(result.body.data);
      };
      const original = records(backup.body.data);
      assert.equal(original.data.transactions.length, size);
      assert.deepEqual(await projected(destination), original);
      assert.deepEqual(await projected(member), original);
      console.log(
        JSON.stringify({
          size,
          operation: "roundTrip",
          matched: true,
          backupBytes: Buffer.byteLength(JSON.stringify(backup.body.data)),
        }),
      );
    } else {
      console.log(
        JSON.stringify({
          size,
          operation: "migrationAndRestore",
          skipped: "export exceeds browser file limit",
        }),
      );
    }
    const plan = await fixture.db.pool.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
       SELECT id FROM ledger_transaction
       WHERE workspace_id=$1 AND posting_date BETWEEN DATE '2026-11-01' AND DATE '2026-11-30'
       ORDER BY posting_date DESC, id DESC LIMIT 25`,
      [workspaceId],
    );
    console.log(
      JSON.stringify({
        size,
        operation: "dateIndexPlan",
        plan: plan.rows[0]["QUERY PLAN"],
      }),
    );
    const scoped = await fixture.db.pool.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
       SELECT id, posting_date, amount_in_paise FROM ledger_transaction
       WHERE workspace_id=$1 AND posting_date BETWEEN DATE '2026-06-01' AND DATE '2026-11-30'`,
      [workspaceId],
    );
    console.log(
      JSON.stringify({
        size,
        operation: "reportRangePlan",
        plan: scoped.rows[0]["QUERY PLAN"],
      }),
    );
    const monthly = await fixture.db.prisma.$queryRaw<
      { "QUERY PLAN": unknown }[]
    >`
      EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${reportLedgerSql(workspaceId, [
        monthRange("2026-11"),
        monthRange("2026-10"),
        { from: "2026-06-01", to: "2026-11-30" },
      ])}`;
    console.log(
      JSON.stringify({
        size,
        operation: "monthlyLedgerPlan",
        plan: monthly[0]?.["QUERY PLAN"],
      }),
    );
  } finally {
    await fixture.close();
  }
}
