import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, it, expect } from "vitest";
import { createApiFixture } from "../support/api.js";
import { api, asset, expense, write } from "../support/finance.js";
import { todayInIndia } from "../../src/finance/core.js";

const suite = createApiFixture();
const scopedReports = createApiFixture();
beforeAll(suite.verify);
afterAll(suite.close);
beforeAll(scopedReports.verify);
afterAll(scopedReports.close);

it("keeps date-only postings on their original side of the India month boundary", async () => {
  expect(todayInIndia(new Date("2026-11-30T18:29:59Z"))).toBe("2026-11-30");
  expect(todayInIndia(new Date("2026-11-30T18:30:00Z"))).toBe("2026-12-01");
  const member = await suite.register();
  await write(member, "post", "/accounts", asset("cash")).expect(201);
  for (const [id, date, amount, revision] of [
    ["november-posting", "2026-11-30", 120, 1],
    ["december-posting", "2026-12-01", 345, 2],
  ] as const)
    await write(
      member,
      "post",
      "/transactions",
      { ...expense(id, amount), date },
      revision,
    ).expect(201);
  for (const [month, date, amount] of [
    ["2026-11", "2026-11-30", 120],
    ["2026-12", "2026-12-01", 345],
  ] as const) {
    const result = await member.agent
      .get(api + "/reports/monthly-expenses")
      .query({ month })
      .expect(200);
    expect(result.body.data.totals.expenses).toBe(amount);
    expect(result.body.data.daily).toEqual([
      expect.objectContaining({ date, expenses: amount }),
    ]);
  }
});

it("persists a workspace ledger, excludes transfers, and filters transaction pages in PostgreSQL", async () => {
  const member = await suite.register();
  await write(member, "post", "/accounts", asset("cash"), 0).expect(201);
  await write(member, "post", "/accounts", asset("savings"), 1).expect(201);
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
    expense("food", 3850000),
    3,
  ).expect(201);
  await write(
    member,
    "post",
    "/transfers",
    {
      id: "saved",
      accountId: "cash",
      destinationAccountId: "savings",
      amountInPaise: 1000000,
      date: "2026-11-10",
    },
    4,
  ).expect(201);
  const report = await member.agent
    .get(api + "/dashboard?month=2026-11")
    .expect(200);
  expect(report.body.data.summary).toMatchObject({
    income: 8500000,
    regular: 3850000,
    expenses: 3850000,
    surplus: 4650000,
  });
  const history = await member.agent
    .get(api + "/accounts/savings/transactions?pageSize=1&sort=amount")
    .expect(200);
  expect(history.body.data.items.map(({ id }: { id: string }) => id)).toEqual([
    "saved",
  ]);
  const search = await member.agent
    .get(
      api +
        "/transactions?search=grocer&category=category-food-groceries&pageSize=1",
    )
    .expect(200);
  expect(search.body.data.pagination).toMatchObject({ total: 1, pageSize: 1 });
  expect(search.body.data.items[0].id).toBe("food");
  const monthly = await member.agent
    .get(api + "/reports/monthly-expenses?from=2026-11-01&to=2026-11-15")
    .expect(200);
  expect(monthly.body.data.totals.expenses).toBe(3850000);
  await write(
    member,
    "patch",
    "/accounts/cash",
    { openingBalance: 999 },
    5,
  ).expect(422);
}, 20000);

it("joins older expenses for a scoped report and its paged refund details", async () => {
  const member = await scopedReports.register();
  await write(member, "post", "/accounts", {
    ...asset("cash", 10000),
    openingDate: "2026-01-01",
  }).expect(201);
  await write(
    member,
    "post",
    "/transactions",
    {
      ...expense("old-expense", 1000),
      date: "2026-05-01",
      expenseClassification: "essential",
    },
    1,
  ).expect(201);
  await write(
    member,
    "post",
    "/refunds",
    {
      id: "november-refund",
      date: "2026-11-30",
      accountId: "cash",
      originalTransactionId: "old-expense",
      amountInPaise: 400,
      merchant: "Fictional return",
    },
    2,
  ).expect(201);
  const report = (
    await member.agent
      .get(api + "/reports/monthly-expenses?month=2026-11&scope=regular")
      .expect(200)
  ).body.data;
  expect(report).toMatchObject({
    totals: { regular: -400, expenses: -400 },
    essential: -400,
    discretionary: 0,
    categories: [{ id: "category-food-groceries", amount: -400 }],
    daily: [
      {
        date: "2026-11-30",
        expenses: -400,
        spendingRows: 1,
        hasExpense: false,
      },
    ],
  });
  const day = (
    await member.agent
      .get(
        api +
          "/transactions?from=2026-11-30&to=2026-11-30&scope=regular&spending=true",
      )
      .expect(200)
  ).body.data;
  expect(day.items).toMatchObject([{ id: "november-refund" }]);
  expect(day.related).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: "old-expense" })]),
  );
  const dashboard = (
    await member.agent.get(api + "/dashboard?month=2026-11").expect(200)
  ).body.data;
  expect(dashboard).toMatchObject({
    accounts: [{ id: "cash", position: 9400, count: 2 }],
    recent: [{ id: "november-refund" }],
    related: [{ id: "old-expense" }],
  });
});

it("replays a committed mutation, rejects changed payload and stale writes, and isolates nested resources", async () => {
  const owner = await suite.register(),
    other = await suite.register(),
    key = randomUUID();
  const first = await write(
    owner,
    "post",
    "/accounts",
    asset("private-wallet"),
    0,
    key,
  ).expect(201);
  const replay = await write(
    owner,
    "post",
    "/accounts",
    asset("private-wallet"),
    0,
    key,
  ).expect(201);
  expect(replay.headers["idempotency-replayed"]).toBe("true");
  expect(replay.body).toEqual(first.body);
  await write(owner, "post", "/accounts", asset("different"), 0, key).expect(
    409,
  );
  await write(
    owner,
    "patch",
    "/accounts/private-wallet",
    { name: "Stale" },
    0,
  ).expect(412);
  await other.agent
    .get(api + "/accounts/private-wallet/transactions")
    .expect(404);
  await write(
    other,
    "post",
    "/transactions",
    expense("cross", 2000, "private-wallet"),
    0,
  ).expect(422);
  await write(
    other,
    "patch",
    "/accounts/private-wallet",
    { name: "Other" },
    0,
  ).expect(404);
  expect((await owner.agent.get(api + "/workspace")).body.revision).toBe(1);
}, 20000);

it("prevents concurrent over-refunds and protects grouped refund deletion", async () => {
  const member = await suite.register();
  await write(member, "post", "/accounts", asset("cash"), 0).expect(201);
  await write(
    member,
    "post",
    "/transactions",
    expense("original", 10000),
    1,
  ).expect(201);
  const refund = (id: string) => ({
    id,
    accountId: "cash",
    amountInPaise: 8000,
    date: "2026-12-01",
    originalTransactionId: "original",
    merchant: "Return",
  });
  const [a, b] = await Promise.all([
    write(member, "post", "/refunds", refund("first"), 2),
    write(member, "post", "/refunds", refund("second"), 2),
  ]);
  expect([a.status, b.status].sort()).toEqual([201, 412]);
  await write(member, "post", "/refunds", refund("excess"), 3).expect(422);
  await write(member, "delete", "/transactions/original", {}, 3).expect(422);
  const result = await member.agent
    .get(api + "/transactions?type=refund")
    .expect(200);
  expect(result.body.data.items).toHaveLength(1);
  const id = result.body.data.items[0].id;
  await write(
    member,
    "post",
    "/transactions/bulk/delete",
    { ids: ["original", id] },
    3,
  ).expect(200);
  expect(
    (await member.agent.get(api + "/transactions")).body.data.pagination.total,
  ).toBe(0);
}, 20000);
