import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createApiFixture, origin } from "../support/api.js";
import { api, asset, expense, write } from "../support/finance.js";
import { reportTypes } from "../../../frontend/src/features/planning/report-data.js";
import { withWorkspaceWrite } from "../../src/repositories/workspaces.js";

let suite: ReturnType<typeof createApiFixture>;
beforeEach(async () => {
  suite = createApiFixture();
  await suite.verify();
});
afterEach(async () => suite.close());

it("preserves event, vendor, contribution, refund and regular budget accounting across reads", async () => {
  const member = await suite.register();
  const expenseEvent = "/events/family";
  await write(member, "post", "/accounts", asset("cash"), 0).expect(201);
  await write(
    member,
    "post",
    "/budgets",
    { month: "2026-11", amount: 4500000, warning: 80 },
    1,
  ).expect(200);
  await write(
    member,
    "post",
    "/transactions",
    {
      id: "salary",
      type: "income",
      accountId: "cash",
      categoryId: "income-salary",
      amountInPaise: 8500000,
      date: "2026-11-01",
      merchant: "Salary",
    },
    2,
  ).expect(201);
  await write(
    member,
    "post",
    "/transactions",
    expense("regular", 3850000),
    3,
  ).expect(201);
  await write(
    member,
    "post",
    "/events",
    {
      id: "family",
      name: "Family day",
      type: "Family function",
      status: "In progress",
      description: "",
      notes: "",
      location: "",
      color: "#a48bfc",
      icon: "home",
      archived: false,
      start: "2026-11-01",
      end: "2026-11-30",
      budget: 2000000,
    },
    4,
  ).expect(201);
  await write(
    member,
    "post",
    expenseEvent + "/allocations",
    {
      id: "food-limit",
      label: "Food",
      categoryId: "category-food-groceries",
      amount: 1500000,
      archived: false,
    },
    5,
  ).expect(201);
  await write(
    member,
    "post",
    expenseEvent + "/vendors",
    {
      id: "vendor",
      name: "Caterer",
      service: "Food",
      categoryId: "category-food-groceries",
      agreed: 1600000,
      contact: "",
      due: "2026-11-22",
      notes: "",
      cancelled: false,
    },
    6,
  ).expect(201);
  await write(
    member,
    "post",
    expenseEvent + "/vendors/vendor/payments",
    {
      id: "event-food",
      accountId: "cash",
      amountInPaise: 1200000,
      date: "2026-11-27",
    },
    7,
  ).expect(201);
  const november = await member.agent
    .get(api + "/dashboard?month=2026-11")
    .expect(200);
  expect(november.body.data.summary).toMatchObject({
    income: 8500000,
    regular: 3850000,
    event: 1200000,
    expenses: 5050000,
    surplus: 3450000,
  });
  expect(november.body.data.budget.remaining).toBe(650000);
  expect(november.body.data.budget).not.toHaveProperty("transactions");
  await write(
    member,
    "post",
    "/transactions",
    expense("acceptance", 50000),
    8,
  ).expect(201);
  const changed = await member.agent
    .get(api + "/dashboard?month=2026-11")
    .expect(200);
  expect(changed.body.data.summary).toMatchObject({
    expenses: 5100000,
    regular: 3900000,
    surplus: 3400000,
  });
  expect(changed.body.data.budget.remaining).toBe(600000);
  await write(
    member,
    "post",
    expenseEvent + "/vendors/vendor/refunds",
    {
      id: "vendor-refund",
      accountId: "cash",
      amountInPaise: 10000,
      date: "2026-12-01",
      originalTransactionId: "event-food",
    },
    9,
  ).expect(201);
  await write(
    member,
    "post",
    expenseEvent + "/contributions",
    {
      id: "gift",
      name: "Relative",
      promised: 80000,
      notes: "",
      cancelled: false,
    },
    10,
  ).expect(201);
  await write(
    member,
    "post",
    expenseEvent + "/contributions/gift/receipts",
    {
      id: "received",
      accountId: "cash",
      amountInPaise: 60000,
      date: "2026-11-27",
    },
    11,
  ).expect(201);
  const vendors = await member.agent
    .get(api + expenseEvent + "/vendors")
    .expect(200);
  expect(vendors.body.data[0].financials).toMatchObject({
    paid: 1190000,
    pending: 410000,
    refunds: 10000,
  });
  const contributors = await member.agent
    .get(api + expenseEvent + "/contributions")
    .expect(200);
  expect(contributors.body.data[0].financials).toMatchObject({
    received: 60000,
    pending: 20000,
  });
  await member.agent
    .get(api + "/transactions?month=2026-12&scope=event")
    .expect(200)
    .expect((response) =>
      expect(response.body.data.items[0].id).toBe("vendor-refund"),
    );
  const other = await suite.register();
  await other.agent.get(api + expenseEvent + "/vendors").expect(404);
  await write(
    other,
    "patch",
    expenseEvent + "/vendors/vendor",
    { name: "Cross workspace" },
    0,
  ).expect(404);
}, 30000);

it("records a recurring payment exactly once and keeps its occurrence usable after deleting the ledger entry", async () => {
  const member = await suite.register();
  await write(member, "post", "/accounts", asset("cash"), 0).expect(201);
  await write(
    member,
    "post",
    "/recurring",
    {
      id: "fiber",
      name: "Internet",
      merchant: "Airtel",
      description: "",
      notes: "",
      amount: 79900,
      variable: false,
      categoryId: "category-utilities",
      accountId: "cash",
      paymentMethod: "UPI",
      frequency: "Monthly",
      interval: 1,
      start: "2026-11-01",
      firstDue: "2026-11-28",
      anchor: "2026-11-28",
      reminderDays: 3,
      status: "Active",
      subscription: true,
    },
    1,
  ).expect(201);
  const route = "/recurring/fiber/occurrences/2026-11-28";
  const payment = {
    action: "record",
    payment: {
      id: "internet",
      accountId: "cash",
      amountInPaise: 79900,
      date: "2026-11-28",
    },
  };
  const key = randomUUID();
  const booked = await write(member, "post", route, payment, 2, key).expect(
    200,
  );
  await write(member, "post", route, payment, 2, key)
    .expect(200)
    .expect("Idempotency-Replayed", "true");
  expect(booked.body.transactionId).toBe("internet");
  await write(member, "post", route, payment, 3).expect(422);
  await member.agent
    .get(api + "/recurring?month=2026-11")
    .expect(200)
    .expect((response) =>
      expect(response.body.data.occurrences[0].status).toBe("Paid"),
    );
  await write(member, "delete", "/transactions/internet", {}, 3).expect(200);
  await write(member, "post", route, { action: "skip" }, 4).expect(200);
  await member.agent
    .get(api + "/transactions?month=2026-11")
    .expect(200)
    .expect((response) => expect(response.body.data.pagination.total).toBe(0));
}, 20000);

it("prevents concurrent workspace reservations from exceeding unallocated cash", async () => {
  const member = await suite.register();
  await write(member, "post", "/accounts", asset("cash", 1000000), 0).expect(
    201,
  );
  await write(
    member,
    "post",
    "/savings",
    {
      id: "car",
      name: "Car",
      type: "Car purchase",
      amount: 30000000,
      target: "2028-01-01",
      start: "2026-11-01",
      priority: "Normal",
      color: "#a48bfc",
      icon: "car",
      notes: "",
      status: "Active",
    },
    1,
  ).expect(201);
  const reservation = (id: string) => ({
    id,
    accountId: "cash",
    amount: 600000,
    kind: "reserve",
    date: "2026-11-27",
    notes: "",
  });
  const [a, b] = await Promise.all(
    ["one", "two"].map((id) =>
      write(member, "post", "/savings/car/allocations", reservation(id), 2),
    ),
  );
  expect([a?.status, b?.status].sort()).toEqual([201, 412]);
  await write(
    member,
    "post",
    "/savings/car/allocations",
    reservation("three"),
    3,
  ).expect(422);
  let report = await member.agent.get(api + "/savings").expect(200);
  expect(report.body.data.accounts).toEqual([
    { id: "cash", available: 400000 },
  ]);
  expect(report.body.data.goals[0].reserved).toBe(600000);
  const account = await member.agent.get(api + "/accounts/cash").expect(200);
  expect(account.body.data.balance.position).toBe(1000000);
  await write(
    member,
    "post",
    "/savings/car/allocations",
    { ...reservation("release"), kind: "release" },
    3,
  ).expect(201);
  report = await member.agent.get(api + "/savings").expect(200);
  expect(report.body.data.goals[0].reserved).toBe(0);
}, 20000);

it("books disbursement, EMI, and prepayment with atomic grouped reversals", async () => {
  const member = await suite.register();
  await write(member, "post", "/accounts", asset("cash"), 0).expect(201);
  await write(
    member,
    "post",
    "/loans",
    {
      id: "car",
      name: "Car financing",
      type: "Car loan",
      lender: "Fixture Bank",
      principal: 60000000,
      annualBps: 950,
      rateType: "Fixed",
      start: "2026-11-01",
      months: 30,
      emi: 2000000,
      firstDue: "2026-12-05",
      accountId: "cash",
      processingFee: 0,
      notes: "",
      status: "Active",
      openingBalance: 0,
      openingDate: "2026-11-01",
    },
    1,
  ).expect(201);
  const route = "/loans/car/payments",
    base = { accountId: "cash", fee: 0, notes: "" };
  await write(
    member,
    "post",
    route,
    {
      ...base,
      kind: "Disbursement",
      principal: 60000000,
      interest: 0,
      date: "2026-11-05",
    },
    2,
  ).expect(201);
  const emi = {
    ...base,
    kind: "EMI",
    principal: 1500000,
    interest: 500000,
    date: "2026-12-05",
    due: "2026-12-05",
  };
  const key = randomUUID();
  const paid = await write(member, "post", route, emi, 3, key).expect(201);
  await write(member, "post", route, emi, 3, key)
    .expect(201)
    .expect("Idempotency-Replayed", "true");
  await write(member, "post", route, emi, 4).expect(422);
  await write(
    member,
    "post",
    route,
    {
      ...base,
      kind: "Prepayment",
      principal: 59000000,
      interest: 0,
      date: "2026-12-06",
    },
    4,
  ).expect(422);
  const prepaid = await write(
    member,
    "post",
    route,
    {
      ...base,
      kind: "Prepayment",
      principal: 5000000,
      interest: 0,
      date: "2026-12-06",
    },
    4,
  ).expect(201);
  const balance = await member.agent.get(api + "/loans/car").expect(200);
  expect(balance.body.data.outstanding).toBe(53500000);
  const spend = await member.agent
    .get(api + "/dashboard?month=2026-12")
    .expect(200);
  expect(spend.body.data.summary).toMatchObject({
    income: 0,
    expenses: 500000,
  });
  await write(
    member,
    "post",
    route + "/" + prepaid.body.id + "/reverse",
    {},
    5,
  ).expect(200);
  await write(
    member,
    "post",
    route + "/" + paid.body.id + "/reverse",
    {},
    6,
  ).expect(200);
  expect(
    (await member.agent.get(api + "/loans/car")).body.data.outstanding,
  ).toBe(60000000);
  expect(
    (await member.agent.get(api + "/transactions")).body.data.pagination.total,
  ).toBe(1);
}, 30000);

it("revalidates synthetic import duplicates and preserves batch receipts through safe undo", async () => {
  const member = await suite.register();
  await write(member, "post", "/accounts", asset("cash"), 0).expect(201);
  await write(
    member,
    "post",
    "/merchant-rules",
    {
      id: "groceries",
      match: "Swiggy",
      mode: "exact",
      direction: "debit",
      categoryId: "category-food-groceries",
      active: true,
      priority: 10,
    },
    1,
  ).expect(201);
  await member.agent
    .get(api + "/merchant-rules")
    .expect(200)
    .expect((response) => expect(response.body.data[0].id).toBe("groceries"));
  const spec = {
    accountId: "cash",
    institution: "HDFC Bank",
    type: "bank",
    period: "2026-11",
    fixture: "everyday",
  };
  const review = await member.agent
    .post(api + "/imports/review")
    .set("Origin", origin)
    .set("X-CSRF-Token", member.csrf)
    .send(spec)
    .expect(200);
  expect(review.body.data.rows).toHaveLength(3);
  expect(review.body.data.rows[0]).toMatchObject({
    categoryId: "category-food-groceries",
    selected: true,
    classStatus: "Matched rule",
  });
  const selection = {
    spec,
    rows: [
      { rowId: "row-1", selected: true },
      {
        rowId: "row-2",
        selected: true,
        type: "expense",
        categoryId: "category-transport",
      },
      {
        rowId: "row-3",
        selected: true,
        type: "expense",
        categoryId: "category-utilities",
      },
    ],
  };
  const key = randomUUID(),
    saved = await write(member, "post", "/imports/confirm", selection, 2, key);
  expect(saved.status, saved.body.error?.message).toBe(201);
  await write(member, "post", "/imports/confirm", selection, 2, key)
    .expect(201)
    .expect("Idempotency-Replayed", "true");
  await write(member, "post", "/imports/confirm", selection, 3).expect(422);
  const ledger = await member.agent
    .get(api + "/transactions?month=2026-11")
    .expect(200);
  expect(ledger.body.data.items[0].statement.batchId).toBe(saved.body.id);
  const path = "/imports/" + saved.body.id;
  await write(member, "post", path + "/undo", {}, 3).expect(200);
  const history = await member.agent.get(api + path).expect(200);
  expect(history.body.data.batch.undoneAt).toBeTruthy();
  expect(history.body.data.batch.receipts).toHaveLength(3);
  expect(
    (await member.agent.get(api + "/transactions")).body.data.pagination.total,
  ).toBe(0);
  const restored = await write(
    member,
    "post",
    "/imports/confirm",
    selection,
    4,
  ).expect(201);
  const matched = (
    await member.agent.get(api + "/transactions?search=Swiggy").expect(200)
  ).body.data.items[0];
  await write(
    member,
    "post",
    "/loans",
    {
      id: "fixture-loan",
      name: "Existing car loan",
      type: "Car loan",
      lender: "Fixture Bank",
      principal: 1000000,
      annualBps: 950,
      rateType: "Fixed",
      start: "2026-11-01",
      months: 30,
      emi: 45000,
      firstDue: "2026-11-26",
      accountId: "cash",
      processingFee: 0,
      notes: "",
      status: "Active",
      openingBalance: 1000000,
      openingDate: "2026-11-01",
    },
    5,
  ).expect(201);
  const payment = await write(
    member,
    "post",
    "/loans/fixture-loan/payments",
    {
      kind: "EMI",
      accountId: "cash",
      date: matched.date,
      due: matched.date,
      principal: 30000,
      interest: 15000,
      fee: 0,
      notes: "",
      match: matched.id,
    },
    6,
  ).expect(201);
  const linked = (
    await member.agent.get(api + "/transactions/" + matched.id).expect(200)
  ).body.data;
  expect(linked).toMatchObject({
    id: matched.id,
    externalId: matched.externalId,
    source: "statement_import",
    statement: matched.statement,
    editRevision: 1,
  });
  const undo = "/imports/" + restored.body.id + "/undo";
  await write(member, "post", undo, {}, 7).expect(422);
  await write(
    member,
    "post",
    "/loans/fixture-loan/payments/" + payment.body.id + "/reverse",
    {},
    7,
  ).expect(200);
  const reversed = (
    await member.agent.get(api + "/transactions/" + matched.id).expect(200)
  ).body.data;
  expect(reversed).toMatchObject({
    ...matched,
    updatedAt: expect.any(String),
    editRevision: 2,
  });
  await write(member, "post", undo, {}, 8).expect(422);
}, 30000);

it("rolls back an earlier posting and its audit record when a subsequent posting violates a foreign key", async () => {
  const member = await suite.register();
  const workspace = member.user.workspaceId;
  await write(member, "post", "/accounts", asset("cash"), 0).expect(201);
  await expect(
    withWorkspaceWrite(suite.db.prisma, workspace, async (tx) => {
      const insert = (id: string, account: string) => tx.$executeRaw`
      INSERT INTO ledger_transaction(workspace_id,id,kind,amount_in_paise,account_id,posting_date,category_id,classification,merchant,payment_method)
      VALUES (${workspace}::uuid,${id},'expense',100,${account},DATE '2026-11-05','category-food-groceries','essential','Fixture','Cash')
    `;
      expect(await insert("first", "cash")).toBe(1);
      await tx.auditLog.create({
        data: {
          workspace_id: workspace,
          actor_id: member.user.id,
          request_id: randomUUID(),
          action: "fixture.rollback",
        },
      });
      await insert("second", "absent-account");
    }),
  ).rejects.toMatchObject({ code: "P2010" });
  const ledger = await member.agent.get(api + "/transactions").expect(200);
  expect(ledger.body.revision).toBe(1);
  expect(ledger.body.data.pagination.total).toBe(0);
  expect(
    await suite.db.prisma.auditLog.count({
      where: { workspace_id: workspace, action: "fixture.rollback" },
    }),
  ).toBe(0);
}, 20000);

it("serves all eleven reports, filtered CSV, and isolated workspace settings", async () => {
  const member = await suite.register();
  await write(member, "post", "/accounts", asset("cash"), 0).expect(201);
  await write(
    member,
    "post",
    "/transactions",
    expense("report", 79900),
    1,
  ).expect(201);
  await write(
    member,
    "patch",
    "/settings",
    {
      appearance: { theme: "light", sidebar: "collapsed" },
      financial: { defaultAccount: "cash", yearStart: 4, pageSize: 20 },
      month: "2026-11",
    },
    2,
  ).expect(200);
  const prefs = await member.agent.get(api + "/settings").expect(200);
  expect(prefs.body.data).toMatchObject({
    appearance: { theme: "light", sidebar: "collapsed" },
    financial: { defaultAccount: "cash", pageSize: 20 },
    month: "2026-11",
  });
  for (const type of reportTypes) {
    const report = await member.agent
      .get(api + "/reports")
      .query({ type, month: "2026-11", scope: "regular" })
      .expect(200);
    expect(report.body.data.report.columns.length).toBeGreaterThan(0);
  }
  const csv = await member.agent
    .get(api + "/reports/export")
    .query({ type: "Category spending", month: "2026-11", account: "cash" })
    .expect(200);
  expect(csv.headers["content-type"]).toMatch(/text\/csv/);
  expect(csv.text).toContain("799");
  const stranger = await suite.register();
  expect(
    (await stranger.agent.get(api + "/settings")).body.data.appearance.theme,
  ).toBe("dark");
}, 30000);
