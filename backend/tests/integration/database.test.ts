import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "../../src/repositories/database.js";
import { withWorkspaceWrite } from "../../src/repositories/workspaces.js";
import {
  assertTestDatabase,
  testDatabaseUrl,
} from "../support/test-database.js";

type Client = pg.PoolClient;
const database = createDatabase(testDatabaseUrl(process.env.TEST_DATABASE_URL));
const persistent = new Set<string>();

async function verifiedClient() {
  const client = await database.pool.connect();
  try {
    await assertTestDatabase(client);
    return client;
  } catch (error) {
    client.release();
    throw error;
  }
}

beforeAll(async () => {
  const client = await verifiedClient();
  client.release();
});

afterAll(async () => {
  try {
    if (persistent.size) {
      const client = await verifiedClient();
      try {
        await client.query("BEGIN");
        for (const id of persistent) {
          await client.query(
            "DELETE FROM ledger_transaction WHERE workspace_id = $1",
            [id],
          );
          await client.query("DELETE FROM account WHERE workspace_id = $1", [
            id,
          ]);
          await client.query("DELETE FROM category WHERE workspace_id = $1", [
            id,
          ]);
          await client.query("DELETE FROM workspace WHERE id = $1", [id]);
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
  } finally {
    await database.disconnect();
  }
});

async function fixture(client: Client, workspace = randomUUID()) {
  await client.query(
    "INSERT INTO workspace(id, name) VALUES ($1, 'Integration workspace')",
    [workspace],
  );
  await client.query(
    "INSERT INTO account(workspace_id,id,name,kind,opening_balance,opening_date) VALUES ($1,'cash','Cash','cash',0,'2026-11-01')",
    [workspace],
  );
  await client.query(
    "INSERT INTO category(workspace_id,id,name,kind) VALUES ($1,'food','Food','expense')",
    [workspace],
  );
  return workspace;
}

async function isolated(run: (client: Client) => Promise<void>) {
  const client = await verifiedClient();
  try {
    await client.query("BEGIN");
    await run(client);
  } finally {
    try {
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  }
}

async function rejected(
  client: Client,
  work: () => Promise<unknown>,
  code: string,
) {
  await client.query("SAVEPOINT invalid_case");
  try {
    await expect(work()).rejects.toMatchObject({ code });
  } finally {
    await client.query("ROLLBACK TO SAVEPOINT invalid_case");
    await client.query("RELEASE SAVEPOINT invalid_case");
  }
}

function expense(
  client: Client,
  workspace: string,
  id: string,
  amount: string,
  account = "cash",
  day = "2026-11-05",
  subcategory: string | null = null,
) {
  return client.query(
    `INSERT INTO ledger_transaction(workspace_id,id,kind,amount_in_paise,account_id,posting_date,category_id,subcategory_id,classification,merchant,payment_method)
    VALUES ($1,$2,'expense',$3,$4,$5,'food',$6,'essential','Fixture','Cash')`,
    [workspace, id, amount, account, day, subcategory],
  );
}

function refund(
  client: Client,
  workspace: string,
  id: string,
  amount: string,
  day = "2026-11-10",
) {
  return client.query(
    `INSERT INTO ledger_transaction(workspace_id,id,kind,amount_in_paise,account_id,posting_date,original_transaction_id,merchant,payment_method)
    VALUES ($1,$2,'refund',$3,'cash',$4,'original','Fixture','Cash')`,
    [workspace, id, amount, day],
  );
}

describe("PostgreSQL 17 relational constraints", () => {
  it("rejects a development URL and connects with the restricted test application role", async () => {
    expect(() => testDatabaseUrl(process.env.DATABASE_URL)).toThrow(/Refusing/);
    expect(() =>
      testDatabaseUrl(process.env.TEST_MIGRATION_DATABASE_URL),
    ).toThrow(/Refusing/);
    await isolated(async (client) => {
      await rejected(
        client,
        () => client.query("SELECT * FROM _prisma_migrations"),
        "42501",
      );
      await rejected(
        client,
        () =>
          client.query(
            "CREATE TABLE public.forbidden_test_ddl (value integer)",
          ),
        "42501",
      );
    });
  });

  it("allows repeated local IDs across workspaces and rejects cross-workspace and mismatched-category links", async () => {
    await isolated(async (client) => {
      const a = await fixture(client),
        b = await fixture(client);
      await client.query(
        "INSERT INTO account(workspace_id,id,name,kind,opening_balance,opening_date) VALUES ($1,'only-b','Private','bank',0,'2026-11-01')",
        [b],
      );
      await expense(client, a, "same-id", "100");
      await expense(client, b, "same-id", "100");
      await rejected(
        client,
        () => expense(client, a, "cross", "100", "only-b"),
        "23503",
      );
      await client.query(
        "INSERT INTO category(workspace_id,id,name,kind) VALUES ($1,'transport','Transport','expense')",
        [a],
      );
      await client.query(
        "INSERT INTO subcategory(workspace_id,id,category_id,name) VALUES ($1,'ride','transport','Ride')",
        [a],
      );
      await rejected(
        client,
        () =>
          expense(
            client,
            a,
            "subcategory",
            "100",
            "cash",
            "2026-11-05",
            "ride",
          ),
        "23503",
      );
    });
  });

  it("enforces money, opening dates, account history, and transfer direction", async () => {
    await isolated(async (client) => {
      const w = await fixture(client);
      await rejected(
        client,
        () => expense(client, w, "too-big", "1000000000000"),
        "23514",
      );
      await rejected(client, () => expense(client, w, "zero", "0"), "23514");
      await rejected(
        client,
        () => expense(client, w, "old", "1", "cash", "2026-10-31"),
        "23514",
      );
      await expense(client, w, "history", "100");
      await rejected(
        client,
        () =>
          client.query(
            "UPDATE account SET opening_balance = 200 WHERE workspace_id=$1 AND id='cash'",
            [w],
          ),
        "23514",
      );
      await rejected(
        client,
        () =>
          client.query(
            `INSERT INTO ledger_transaction(workspace_id,id,kind,amount_in_paise,account_id,destination_account_id,posting_date,merchant,payment_method)
        VALUES ($1,'self','transfer',100,'cash','cash','2026-11-05','Fixture','Cash')`,
            [w],
          ),
        "23514",
      );
    });
  });

  it("bounds combined refunds and rejects an earlier refund or unsafe expense edit or deletion", async () => {
    await isolated(async (client) => {
      const w = await fixture(client);
      await expense(client, w, "original", "1000");
      await refund(client, w, "valid", "600");
      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      await rejected(client, () => refund(client, w, "excess", "401"), "23514");
      await rejected(
        client,
        () => refund(client, w, "earlier", "50", "2026-11-04"),
        "23514",
      );
      await rejected(
        client,
        () =>
          client.query(
            "UPDATE ledger_transaction SET amount_in_paise=599 WHERE workspace_id=$1 AND id='original'",
            [w],
          ),
        "23514",
      );
      await rejected(
        client,
        () =>
          client.query(
            "DELETE FROM ledger_transaction WHERE workspace_id=$1 AND id='original'",
            [w],
          ),
        "23503",
      );
    });
  });

  it("enforces parent allocation and recurring occurrence uniqueness", async () => {
    await isolated(async (client) => {
      const w = await fixture(client);
      await client.query(
        "INSERT INTO monthly_budget(workspace_id,month,amount) VALUES ($1,'2026-11-01',4500000)",
        [w],
      );
      const cap = (id: string) =>
        client.query(
          "INSERT INTO category_budget(workspace_id,id,month,category_id,amount) VALUES ($1,$2,'2026-11-01','food',1000)",
          [w, id],
        );
      await cap("cap-a");
      await rejected(client, () => cap("cap-b"), "23505");
      await client.query(
        `INSERT INTO recurring_item(workspace_id,id,name,merchant,amount,category_id,account_id,payment_method,frequency,interval_days,start_date,first_due,anchor_date,reminder_days,status)
        VALUES ($1,'internet','Internet','Internet',79900,'food','cash','UPI','Monthly',1,'2026-11-01','2026-11-05','2026-11-05',1,'Active')`,
        [w],
      );
      const occurrence = (id: string) =>
        client.query(
          "INSERT INTO recurring_occurrence(workspace_id,id,item_id,scheduled_date,due_date) VALUES ($1,$2,'internet','2026-11-05','2026-11-05')",
          [w, id],
        );
      await occurrence("first");
      await rejected(client, () => occurrence("duplicate"), "23505");
    });
  });

  it("validates an atomic principal and interest EMI group and rejects an incomplete group", async () => {
    await isolated(async (client) => {
      const w = await fixture(client);
      await client.query(
        "INSERT INTO account(workspace_id,id,name,kind,opening_balance,opening_date) VALUES ($1,'liability','Car debt','loan',10000000,'2026-11-01')",
        [w],
      );
      await client.query(
        `INSERT INTO loan(workspace_id,id,name,kind,lender,principal,liability_id,annual_bps,rate_type,start_date,months,emi,first_due,account_id,status)
        VALUES ($1,'car','Car','Car loan','Fixture',10000000,'liability',950,'Fixed','2026-11-01',12,2000000,'2026-11-05','cash','Active')`,
        [w],
      );
      const pay = (id: string, due: string) =>
        client.query(
          "INSERT INTO loan_payment(workspace_id,id,loan_id,posting_date,due_date,kind) VALUES ($1,$2,'car','2026-11-05',$3,'EMI')",
          [w, id, due],
        );
      await rejected(
        client,
        async () => {
          await pay("incomplete", "2026-12-05");
          await client.query("SET CONSTRAINTS ALL IMMEDIATE");
        },
        "23514",
      );
      await pay("emi", "2026-11-05");
      await client.query(
        `INSERT INTO ledger_transaction(workspace_id,id,kind,amount_in_paise,account_id,destination_account_id,posting_date,merchant,payment_method)
        VALUES ($1,'principal','transfer',1500000,'cash','liability','2026-11-05','Fixture','Bank transfer')`,
        [w],
      );
      await expense(client, w, "interest", "500000");
      await client.query(
        `INSERT INTO loan_payment_leg(workspace_id,payment_id,transaction_id,posting_date,kind,transaction_kind)
        VALUES ($1,'emi','principal','2026-11-05','principal','transfer'), ($1,'emi','interest','2026-11-05','interest','expense')`,
        [w],
      );
      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      await rejected(client, () => pay("duplicate", "2026-11-05"), "23505");
      await rejected(
        client,
        () =>
          client.query(
            "DELETE FROM loan_payment_leg WHERE workspace_id=$1 AND payment_id='emi'",
            [w],
          ),
        "23514",
      );
    });
  });

  it("accepts a single savings reservation link per transfer and rejects an expense as its source", async () => {
    await isolated(async (client) => {
      const w = await fixture(client);
      await client.query(
        "INSERT INTO account(workspace_id,id,name,kind,opening_balance,opening_date) VALUES ($1,'saving','Savings','savings',0,'2026-11-01')",
        [w],
      );
      await client.query(
        "INSERT INTO savings_goal(workspace_id,id,name,kind,amount,target_date,start_date,priority,color,icon,status) VALUES ($1,'goal','Trip','Vacation',100000,'2027-03-01','2026-11-01','Normal','#a48bfc','tag','Active')",
        [w],
      );
      await client.query(
        `INSERT INTO ledger_transaction(workspace_id,id,kind,amount_in_paise,account_id,destination_account_id,posting_date,merchant,payment_method)
        VALUES ($1,'move','transfer',10000,'cash','saving','2026-11-05','Fixture','Bank transfer')`,
        [w],
      );
      await expense(client, w, "spend", "1000");
      const reserve = (id: string, link: string) =>
        client.query(
          "INSERT INTO savings_allocation(workspace_id,id,goal_id,account_id,amount,kind,transfer_id,posting_date) VALUES ($1,$2,'goal','saving',1000,'reserve',$3,'2026-11-05')",
          [w, id, link],
        );
      await reserve("first", "move");
      await rejected(client, () => reserve("second", "move"), "23505");
      await rejected(client, () => reserve("expense", "spend"), "23503");
    });
  });

  it("guards active statement identities while preserving history after undo", async () => {
    await isolated(async (client) => {
      const w = await fixture(client);
      await client.query(
        "INSERT INTO import_batch(workspace_id,id,name,statement_key,institution,account_id,period,statement_type,extracted,skipped_duplicates) VALUES ($1,'batch','Demo','key','Bank','cash','2026-11-01','bank',2,0)",
        [w],
      );
      await expense(client, w, "source-one", "1000");
      await expense(client, w, "source-two", "1000");
      const receipt = (id: string, tx: string) =>
        client.query(
          `INSERT INTO import_row(workspace_id,id,batch_id,historical_transaction_id,transaction_id,source_row_id,direction,fingerprint,identity_key,identity_hash,transaction_revision)
         VALUES ($1,$2,'batch',$3,$3,$2,'debit','example','identity',decode(repeat('01',32),'hex'),0)`,
          [w, id, tx],
        );
      await receipt("first", "source-one");
      await rejected(client, () => receipt("second", "source-two"), "23505");
      await client.query(
        "UPDATE import_row SET transaction_id = NULL WHERE workspace_id=$1 AND id='first'",
        [w],
      );
      await client.query(
        "DELETE FROM ledger_transaction WHERE workspace_id=$1 AND id='source-one'",
        [w],
      );
      await receipt("second", "source-two");
      const {
        rows: [old],
      } = await client.query(
        "SELECT historical_transaction_id, transaction_id FROM import_row WHERE workspace_id=$1 AND id='first'",
        [w],
      );
      expect(old).toEqual({
        historical_transaction_id: "source-one",
        transaction_id: null,
      });
    });
  });

  it("serializes concurrent writes and rolls back an aggregate that exceeds the v3 ledger bound", async () => {
    const client = await verifiedClient();
    const w = randomUUID();
    try {
      await client.query("BEGIN");
      await fixture(client, w);
      await client.query("COMMIT");
      persistent.add(w);
      const record = (id: string) =>
        withWorkspaceWrite(
          database.prisma,
          w,
          (tx) => tx.$executeRaw`
        INSERT INTO ledger_transaction(workspace_id,id,kind,amount_in_paise,account_id,posting_date,category_id,classification,merchant,payment_method)
        VALUES (${w}::uuid,${id},'expense',600000000000,'cash',DATE '2026-11-05','food','essential','Fixture','Cash')
      `,
        );
      const results = await Promise.allSettled([
        record("concurrent-a"),
        record("concurrent-b"),
      ]);
      expect(
        results.filter(({ status }) => status === "fulfilled"),
      ).toHaveLength(1);
      expect(results.find(({ status }) => status === "rejected")).toMatchObject(
        { status: "rejected", reason: expect.any(RangeError) },
      );
      const {
        rows: [row],
      } = await client.query(
        "SELECT SUM(amount_in_paise)::text AS total FROM ledger_transaction WHERE workspace_id=$1",
        [w],
      );
      expect(row.total).toBe("600000000000");
      const {
        rows: [workspace],
      } = await client.query(
        "SELECT revision::text AS revision FROM workspace WHERE id=$1",
        [w],
      );
      expect(workspace.revision).toBe("1");
      await expect(
        withWorkspaceWrite(
          database.prisma,
          w,
          (tx) => tx.$executeRaw`
        INSERT INTO account(workspace_id,id,name,kind,opening_balance,opening_date)
        VALUES (${w}::uuid,'asset-a','A','cash',600000000000,DATE '2026-11-01'),
               (${w}::uuid,'asset-b','B','cash',-600000000000,DATE '2026-11-01')
      `,
        ),
      ).rejects.toBeInstanceOf(RangeError);
      const {
        rows: [accounts],
      } = await client.query(
        "SELECT COUNT(*)::integer AS count FROM account WHERE workspace_id=$1",
        [w],
      );
      expect(accounts.count).toBe(1);
    } finally {
      client.release();
    }
  });
});
