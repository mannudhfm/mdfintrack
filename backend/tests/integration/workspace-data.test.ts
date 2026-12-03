import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDemoDataset } from "../../../frontend/src/features/financial/seed.js";
import { MAX_BACKUP_BYTES } from "../../../frontend/src/features/planning/backup.js";
import { createApiFixture, demoPassword, origin } from "../support/api.js";
import { asset, expense, write, type Member } from "../support/finance.js";

const suite = createApiFixture();
beforeAll(suite.verify);
afterAll(suite.close);
const prefix = "/api/v1";
const route = "/workspace/data";
const full = { version: 3, month: "2026-11", data: createDemoDataset() };
const empty = { ...full, data: { ...full.data, transactions: [] } };
function preview(user: Member, mode: "migrate" | "restore", backup: unknown) {
  return user.agent
    .post(prefix + route + "/preview")
    .set("Origin", origin)
    .set("X-CSRF-Token", user.csrf)
    .send({ mode, backup });
}
function save(
  user: Member,
  mode: "migrate" | "restore",
  backup: unknown,
  confirmed: { revision: number; data: { fingerprint: string } },
  key = randomUUID(),
) {
  return write(
    user,
    "post",
    route + "/" + mode,
    { backup, fingerprint: confirmed.data.fingerprint },
    confirmed.revision,
    key,
  );
}
it("migrates a complete browser dataset once, preserving November totals and stable links", async () => {
  const user = await suite.register();
  const other = await suite.register();
  const reviewed = await preview(user, "migrate", full).expect(200);
  expect(reviewed.body.data).toMatchObject({
    eligible: true,
    previouslyMigrated: false,
    incoming: {
      counts: {
        transactions: full.data.transactions.length,
        events: full.data.events.length,
        loans: full.data.planning.loans.length,
      },
      totals: {
        income: 8500000,
        regular: 3850000,
        event: 1200000,
        expenses: 5050000,
        surplus: 3450000,
      },
      planned: 4500000,
      remaining: 650000,
    },
    current: { counts: { transactions: 0 } },
  });
  const key = randomUUID();
  const migrated = await save(user, "migrate", full, reviewed.body, key);
  expect(migrated.status, migrated.body.error?.message).toBe(200);
  await save(user, "migrate", full, reviewed.body, key)
    .expect(200)
    .expect("Idempotency-Replayed", "true");
  const replay = await preview(user, "migrate", full).expect(200);
  expect(replay.body.data.previouslyMigrated).toBe(true);
  const confirmed = await save(user, "migrate", full, replay.body).expect(200);
  expect(confirmed.body).toMatchObject({ revision: 1, repeated: true });
  const member = await user.agent.get(prefix + "/workspace/view").expect(200);
  expect(
    member.body.data.dataset.transactions
      .map((row: { id: string }) => row.id)
      .sort(),
  ).toEqual(full.data.transactions.map((row) => row.id).sort());
  expect(member.body.data.dataset.planning.loans).toEqual(
    full.data.planning.loans,
  );
  const reference = await user.agent
    .get(prefix + "/workspace/view?ledger=omit")
    .expect(200);
  expect(reference.body.data.dataset.transactions).toEqual([]);
  const page = await user.agent
    .get(prefix + "/transactions?month=2026-11&page=1&pageSize=5")
    .expect(200);
  expect(page.body.data.items).toHaveLength(5);
  expect(page.body.data.summary.expenses).toBe(5050000);
  const dashboard = await user.agent
    .get(prefix + "/dashboard?month=2026-11")
    .expect(200);
  expect(dashboard.body.data.budget.rows.length).toBeGreaterThan(0);
  for (const row of dashboard.body.data.budget.rows)
    expect(row).not.toHaveProperty("transactions");
  const different = await other.agent.get(prefix + "/transactions").expect(200);
  expect(different.body.data.pagination.total).toBe(0);
  expect(
    await suite.db.prisma.migrationRecord.count({
      where: { workspace_id: user.user.workspaceId },
    }),
  ).toBe(1);
}, 30000);

it("requires a fresh fingerprint, workspace revision and recent authentication before restoring", async () => {
  const user = await suite.register();
  await write(user, "post", "/accounts", asset("cash"), 0).expect(201);
  await write(user, "post", "/transactions", expense("first", 50000), 1).expect(
    201,
  );
  // Export a real workspace snapshot, then make a newer posting.
  const exported = (
    await user.agent.get(prefix + route + "/backup").expect(200)
  ).body.data;
  expect(exported).toMatchObject({
    format: "MD FinTrack backup",
    version: 3,
    data: { transactions: [{ id: "first" }] },
  });
  expect(JSON.stringify(exported)).not.toMatch(
    /password_hash|token_hash|workspace_id/,
  );
  const old = await preview(user, "restore", exported).expect(200);
  await write(
    user,
    "post",
    "/transactions",
    expense("second", 71000),
    2,
  ).expect(201);
  await save(user, "restore", exported, old.body).expect(412);
  const reviewed = await preview(user, "restore", exported).expect(200);
  await save(
    user,
    "restore",
    {
      ...exported,
      month: exported.month === "2026-01" ? "2026-02" : "2026-01",
    },
    reviewed.body,
  ).expect(409);
  await preview(user, "restore", {
    ...exported,
    data: { ...exported.data, workspace_id: randomUUID() },
  }).expect(422);
  const overLimit = await preview(user, "restore", {
    ...exported,
    data: { ...exported.data, padding: "x".repeat(MAX_BACKUP_BYTES) },
  }).expect(413);
  expect(overLimit.body.error.code).toBe("BACKUP_TOO_LARGE");
  await suite.db.prisma.session.updateMany({
    where: { user_id: user.user.id },
    data: {
      authenticated_at: new Date(Date.now() - 8 * 60_000),
      created_at: new Date(Date.now() - 9 * 60_000),
    },
  });
  await save(user, "restore", exported, reviewed.body).expect(403);
  await user.agent
    .post(prefix + "/auth/reauthenticate")
    .set("Origin", origin)
    .set("X-CSRF-Token", user.csrf)
    .send({ currentPassword: demoPassword })
    .expect(200);
  const restored = await save(user, "restore", exported, reviewed.body);
  expect(restored.status, restored.body.error?.message).toBe(200);
  const rows = await user.agent.get(prefix + "/transactions").expect(200);
  expect(rows.body.data.items.map((row: { id: string }) => row.id)).toEqual([
    "first",
  ]);
  await user.agent.get(prefix + "/auth/me").expect(200);
}, 30000);

it("imports a valid empty ledger and rejects full migration into a workspace with activity", async () => {
  const user = await suite.register();
  const starter = {
    ...empty,
    data: {
      ...empty.data,
      planning: { ...empty.data.planning, loanPayments: [], occurrences: [] },
    },
  };
  const reviewed = await preview(user, "migrate", starter).expect(200);
  await save(user, "migrate", starter, reviewed.body).expect(200);
  const current = await user.agent.get(prefix + "/transactions").expect(200);
  expect(current.body.data.pagination.total).toBe(0);
  const blocked = await preview(user, "migrate", full).expect(200);
  expect(blocked.body.data.eligible).toBe(false);
  await save(user, "migrate", full, blocked.body).expect(409);
}, 30000);

it("preserves archived statement sources and rolls back a replacement rejected by PostgreSQL", async () => {
  const user = await suite.register();
  await write(user, "post", "/accounts", asset("cash"), 0).expect(201);
  const spec = {
    accountId: "cash",
    institution: "HDFC Bank",
    type: "bank",
    period: "2026-11",
    fixture: "everyday",
  };
  const rows = [
    {
      rowId: "row-1",
      selected: true,
      type: "expense",
      categoryId: "category-food-groceries",
    },
    {
      rowId: "row-2",
      selected: true,
      type: "expense",
      categoryId: "category-transport",
    },
  ];
  const imported = await write(
    user,
    "post",
    "/imports/confirm",
    { spec, rows },
    1,
  ).expect(201);
  await write(
    user,
    "post",
    "/imports/" + imported.body.id + "/undo",
    {},
    2,
  ).expect(200);
  const exported = (
    await user.agent.get(prefix + route + "/backup").expect(200)
  ).body.data;
  expect(exported.receiptSources).toHaveLength(2);
  expect(exported.receiptSources[0]).toEqual(
    expect.objectContaining({
      sourceRow: expect.stringMatching(/^row-[12]$/),
      description: expect.any(String),
    }),
  );
  await write(
    user,
    "post",
    "/transactions",
    expense("retain-after-rollback", 50000),
    3,
  ).expect(201);
  const [first, second] = exported.receiptSources;
  const faulty = {
    ...exported,
    receiptSources: [first, { ...second, sourceRow: first.sourceRow }],
  };
  const attempt = await preview(user, "restore", faulty).expect(200);
  await save(user, "restore", faulty, attempt.body).expect(409);
  expect(
    (await user.agent.get(prefix + "/transactions").expect(200)).body.data
      .items,
  ).toEqual([expect.objectContaining({ id: "retain-after-rollback" })]);
  const confirmed = await preview(user, "restore", exported).expect(200);
  await save(user, "restore", exported, confirmed.body).expect(200);
  const actual = (await user.agent.get(prefix + route + "/backup").expect(200))
    .body.data;
  expect(actual.receiptSources).toEqual(exported.receiptSources);
  expect(actual.data.transactions).toEqual([]);
}, 30000);
