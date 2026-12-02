import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import axe from "axe-core";
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type Page,
} from "playwright-core";
import { preview, type PreviewServer } from "vite";
import { createApiFixture, demoPassword } from "../support/api.js";

const web = "http://127.0.0.1:15173";
const browsers = { chromium, firefox, webkit };
const engine = process.env.MDFINTRACK_BROWSER ?? "chromium";
if (engine !== "chromium" && engine !== "firefox" && engine !== "webkit")
  throw Error("Choose chromium, firefox, or webkit in MDFINTRACK_BROWSER.");
const browserType = browsers[engine];
const scanAccessibility = process.env.MDFINTRACK_AXE === "1";
const accessibility: string[] = [];
type RetryReply = {
  key: string | string[] | undefined;
  status: number | undefined;
  replayed: string | string[] | undefined;
};
let retryProbe: RetryReply[] | undefined;
const executablePath = [
  process.env.MDFINTRACK_CHROME_BINARY,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((path): path is string => Boolean(path && existsSync(path)));
if (engine === "chromium" && !executablePath)
  throw Error(
    "Set MDFINTRACK_CHROME_BINARY to a Chromium-based browser binary.",
  );
const frontend = fileURLToPath(new URL("../../../frontend/", import.meta.url));
if (!existsSync(frontend + "dist/sw.js"))
  throw Error("Build the frontend before browser verification.");

const fixture = createApiFixture(web);
let browser: Browser | undefined,
  ui: PreviewServer | undefined,
  server: ReturnType<typeof fixture.app.listen> | undefined;
const report = (message: string) => console.log("Passed " + message);
const waitDashboard = (page: Page) =>
  page.getByRole("heading", { name: /Welcome back/ }).waitFor();
async function waitRoute(page: Page, name: string | RegExp) {
  try {
    await page.getByRole("heading", { name, level: 1 }).waitFor();
  } catch (cause) {
    const headings = await page
      .getByRole("heading", { level: 1 })
      .allTextContents();
    throw Error(
      "Expected heading " +
        name +
        " at " +
        page.url() +
        ". Found " +
        JSON.stringify(headings),
      { cause },
    );
  }
}
async function scan(page: Page, location: string) {
  if (!scanAccessibility) return;
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => {
    const browserAxe = (window as Window & { axe?: typeof axe }).axe;
    if (!browserAxe) throw Error("Accessibility scanner did not load.");
    const result = await browserAxe.run({
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
      },
    });
    return result.violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((node) => node.target.join(" ")),
    }));
  });
  for (const violation of violations) {
    const result = location + " " + JSON.stringify(violation);
    accessibility.push(result);
    console.log("Accessibility finding " + result);
  }
}
async function fetchData(page: Page, path: string) {
  const response = await page.request.get(web + "/api/v1" + path);
  assert.equal(response.status(), 200, path);
  return response.json();
}
async function visit(page: Page, path: string) {
  await page.goto(web + path, { waitUntil: "domcontentloaded" });
}
async function register(page: Page, suffix: string) {
  const email = randomUUID() + "@example.test";
  await visit(page, "/register");
  await waitRoute(page, "Create your account");
  const name = "Phase 5 test " + suffix;
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(demoPassword);
  await page.getByLabel("Confirm password").fill(demoPassword);
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/auth/register") &&
      r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  const registered = await response;
  assert.equal(
    registered.status(),
    201,
    JSON.stringify((await registered.json()).error ?? {}),
  );
  const { user } = await registered.json();
  fixture.trackUser(user);
  await waitDashboard(page);
  return { email, user };
}
async function login(page: Page, email: string) {
  await visit(page, "/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(demoPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await waitDashboard(page);
}
async function addExpense(page: Page, merchant: string, amount: string) {
  await page
    .getByRole("button", { name: "Add transaction", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: /Amount/ }).fill(amount);
  await dialog.getByRole("textbox", { name: /Merchant/ }).fill(merchant);
  const posted = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/transactions") &&
      r.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Add transaction", exact: true })
    .click();
  const response = await posted;
  assert.equal(
    response.status(),
    201,
    JSON.stringify((await response.json()).error ?? {}),
  );
  await dialog.waitFor({ state: "hidden" });
}

async function verifyConflictsAndRetries(page: Page) {
  const other = await page.context().newPage();
  try {
    const open = async (target: Page, name: string) => {
      await visit(target, "/accounts");
      await target.getByRole("button", { name: "Edit", exact: true }).click();
      const editor = target.getByRole("dialog");
      await editor.locator('input[name="name"]').fill(name);
      return editor;
    };
    const draft = await open(page, "Older draft"),
      fresh = await open(other, "Browser fixture updated");
    await fresh.getByRole("button", { name: "Save account" }).click();
    await fresh.waitFor({ state: "hidden" });
    await page.bringToFront();
    await draft.getByRole("button", { name: "Save account" }).click();
    await draft
      .getByRole("alert")
      .filter({ hasText: "The workspace changed" })
      .waitFor();
    assert.equal(
      await draft.locator('input[name="name"]').inputValue(),
      "Older draft",
    );
    assert.equal(
      (await fetchData(other, "/accounts")).data[0].account.name,
      "Browser fixture updated",
    );
    await draft.getByRole("button", { name: "Cancel" }).click();
  } finally {
    await other.close();
  }

  await visit(page, "/");
  await waitDashboard(page);
  const replies: RetryReply[] = [];
  retryProbe = replies;
  try {
    await page
      .getByRole("button", { name: "Add transaction", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: /Amount/ }).fill("9");
    await dialog
      .getByRole("textbox", { name: /Merchant/ })
      .fill("Browser retry fixture");
    await dialog
      .getByRole("button", { name: "Add transaction", exact: true })
      .click();
    await dialog
      .getByRole("alert")
      .filter({ hasText: "Retry this same submission" })
      .waitFor();
    await dialog
      .getByRole("button", { name: "Add transaction", exact: true })
      .click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(replies.length, 2);
    assert(replies[0]?.key);
    assert.equal(replies[0].key, replies[1]?.key);
    assert.equal(replies[0].status, 201);
    assert.equal(replies[1]?.status, 201);
    assert.equal(replies[1]?.replayed, "true");
    const rows = await fetchData(
      page,
      "/transactions?search=Browser%20retry%20fixture",
    );
    assert.equal(rows.data.pagination.total, 1);
  } finally {
    retryProbe = undefined;
  }
  report("stale draft protection and replay after losing a committed response");
}

async function layout(page: Page, backup: Buffer) {
  const widths = [320, 375, 768, 1024, 1440, 1920];
  async function verifyDialog(name: string) {
    const dialog = page.getByRole("dialog", { name, exact: true });
    await dialog.waitFor();
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      assert(
        await dialog.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.left >= -1 && bounds.right <= innerWidth + 1;
        }),
        name + " overflow at " + width,
      );
    }
    await scan(page, name);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  }
  const paths: [string, string | RegExp][] = [
    ["/", /Welcome back/],
    ["/transactions", "All Transactions"],
    ["/accounts", "Accounts"],
    ["/categories", "Categories"],
    ["/monthly-expenses", "Monthly Expenses"],
    ["/events", "Events & Functions"],
    ["/events/family-celebration", "Family Celebration"],
    ["/import", "Statement Import"],
    ["/budgets", "Budgets"],
    ["/recurring", "Recurring Expenses"],
    ["/goals", "Savings Goals"],
    ["/loans", "Loans & Debts"],
    ["/loans/demo-vehicle-loan", "Demo vehicle financing"],
    ["/reports", "Reports & Insights"],
    ["/settings", "Settings"],
    ["/settings/security", "Account and security"],
    ["/login", "Sign in"],
    ["/register", "Create your account"],
  ];
  for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit(page, "/settings");
    await waitRoute(page, "Settings");
    await page.getByRole("combobox", { name: /^Theme/ }).selectOption(theme);
    await page.getByRole("button", { name: "Save appearance" }).click();
    await page.getByText("Appearance saved.", { exact: true }).waitFor();
    for (const [path, title] of paths) {
      await visit(page, path);
      await waitRoute(page, title);
      await page.waitForFunction(
        (expected) => document.documentElement.dataset.theme === expected,
        theme,
      );
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        const shell = await page.evaluate(() => ({
          style: document.documentElement.dataset.theme,
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        }));
        assert.equal(
          shell.overflow,
          false,
          path + " overflow at " + width + " in " + theme,
        );
        assert.equal(shell.style, theme, path + " theme");
      }
      await scan(page, path + " " + theme);
      if (path === "/") {
        await page.setViewportSize({ width: 320, height: 900 });
        const toggle = page.getByRole("button", { name: "Open navigation" });
        const target = await toggle.boundingBox();
        assert(target && target.width >= 24 && target.height >= 24);
        const menu = page.getByRole("dialog", {
          name: "MD FinTrack",
          exact: true,
        });
        await toggle.focus();
        await page.keyboard.press("Enter");
        await menu.waitFor();
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden" });
        await page.waitForFunction(
          () =>
            document.activeElement?.getAttribute("aria-label") ===
            "Open navigation",
        );
        await page.keyboard.press("Enter");
        await menu.getByRole("link", { name: "Accounts", exact: true }).click();
        await waitRoute(page, "Accounts");
        await menu.waitFor({ state: "hidden" });
      }
      if (path === "/settings") {
        await page
          .getByRole("button", { name: "Preview browser migration" })
          .click();
        await verifyDialog("Confirm browser migration");
        await page.getByLabel("Choose backup file").setInputFiles({
          name: "workspace.json",
          mimeType: "application/json",
          buffer: backup,
        });
        await page
          .getByRole("button", { name: "Preview workspace replacement" })
          .click();
        await verifyDialog("Review workspace restore");
      }
    }
  }
  report("18 routes and both data dialogs at six widths in both themes");
  report(
    "mobile navigation, Escape dismissal, and focus restoration in both themes",
  );
}

async function verifyAdvancedWorkflows(page: Page) {
  const dialog = page.getByRole("dialog");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const submit = async (name: string) => {
    await dialog.getByRole("button", { name, exact: true }).click();
    const validation = dialog.getByRole("alert").first();
    const issue = await Promise.race([
      dialog.waitFor({ state: "hidden" }).then(() => null),
      validation.waitFor().then(() => validation.innerText()),
    ]);
    assert.equal(issue, null, name + " failed");
  };
  const amount = async (value: string) =>
    dialog.getByRole("textbox", { name: "Amount in rupees" }).fill(value);

  await visit(page, "/events/family-celebration");
  await waitRoute(page, "Family Celebration");
  await page.getByRole("tab", { name: "Overview" }).focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(
    await page
      .getByRole("tab", { name: "Expenses" })
      .getAttribute("aria-selected"),
    "true",
  );
  await page.getByRole("tab", { name: "Vendors" }).click();
  await button("Record payment").first().click();
  await amount("100");
  await submit("Add transaction");
  const vendors = (await fetchData(page, "/events/family-celebration/vendors"))
    .data;
  assert(
    vendors.some(
      (entry: { financials: { paid: number } }) =>
        entry.financials.paid >= 10000,
    ),
  );
  await page.getByRole("tab", { name: "Contributions" }).click();
  await button("Add contribution").click();
  await dialog.getByLabel("Contributor").fill("Browser contributor");
  await dialog.getByLabel("Promised amount in INR").fill("300");
  await submit("Save contribution");
  const contribution = page
    .getByRole("article")
    .filter({ hasText: "Browser contributor" });
  await contribution.getByRole("button", { name: "Record receipt" }).click();
  await amount("120");
  await submit("Add transaction");
  assert.equal(
    (
      await fetchData(page, "/events/family-celebration/contributions")
    ).data.find(
      (entry: { contribution: { name: string } }) =>
        entry.contribution.name === "Browser contributor",
    ).financials.received,
    12000,
  );
  report("vendor advance, contribution receipt, and keyboard event tabs");

  await visit(page, "/recurring");
  await waitRoute(page, "Recurring Expenses");
  const creatingPayment = page.waitForResponse(
    (reply) =>
      reply.request().method() === "POST" &&
      reply.url().includes("/occurrences/"),
  );
  await button("Record payment").first().click();
  await submit("Add transaction");
  assert.equal((await creatingPayment).status(), 200);
  await visit(page, "/goals");
  await waitRoute(page, "Savings Goals");
  const goal = page.getByRole("article").filter({ hasText: "Emergency fund" });
  await goal.getByRole("button", { name: "Manage funds" }).click();
  await dialog.locator('select[name="account"]').selectOption("savings");
  await dialog.locator('input[name="amount"]').fill("100");
  await submit("Save");
  const allocations = (
    await fetchData(page, "/savings/demo-goal-emergency/allocations")
  ).data;
  assert(
    allocations.items.some(
      (entry: { amount: number }) => entry.amount === 10000,
    ),
  );
  report("recurring payment and savings reservation");

  await visit(page, "/loans/demo-vehicle-loan");
  await waitRoute(page, "Demo vehicle financing");
  await button("Record disbursement").click();
  await dialog.getByLabel("Posting date").fill("2026-12-01");
  await dialog.getByLabel("Principal in INR").fill("500");
  await submit("Save payment");
  await button("Record EMI").first().click();
  await dialog.getByLabel("Scheduled installment").selectOption("2026-12-10");
  await dialog.getByLabel("Posting date").fill("2026-12-10");
  await dialog.getByLabel("Principal in INR").fill("1000");
  await dialog.getByLabel("Interest in INR").fill("200");
  await submit("Save payment");
  const loan = (await fetchData(page, "/loans/demo-vehicle-loan")).data;
  assert(
    loan.payments.some((payment: { kind: string }) => payment.kind === "EMI"),
  );
  await page
    .locator(".event-data-row")
    .filter({ hasText: /EMI/ })
    .filter({ has: button("Reverse payment") })
    .getByRole("button", { name: "Reverse payment", exact: true })
    .click();
  await submit("Reverse payment");
  const after = (await fetchData(page, "/loans/demo-vehicle-loan")).data;
  assert(
    !after.payments.some((payment: { kind: string }) => payment.kind === "EMI"),
  );
  report("loan disbursement, EMI split, and grouped reversal");

  await visit(page, "/import");
  await waitRoute(page, "Statement Import");
  await button("Use demo statement").click();
  await button("Continue to classification").click();
  await button("Review transactions").click();
  await button("Review confirmation").click();
  await button("Confirm import").click();
  await page.getByText(/transactions saved · Batch/).waitFor();
  const batches = (await fetchData(page, "/imports")).data;
  assert.equal(batches.length, 1);
  const showHistory = button("View history");
  if (await showHistory.count()) await showHistory.click();
  await button("Undo import").click();
  await submit("Confirm undo");
  const undone = (await fetchData(page, "/imports")).data[0];
  assert(undone.undoneAt);
  report("server-reviewed synthetic statement import and undo");
}

async function verifyTransfersAndRefunds(page: Page) {
  const month = "/dashboard?month=2026-11",
    before = (await fetchData(page, month)).data.summary;
  await visit(page, "/transactions?add=transfer&account=salary");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Destination account").selectOption("savings");
  await dialog.getByLabel("Amount in rupees").fill("321");
  await dialog.getByLabel("Transaction date").fill("2026-11-30");
  await dialog
    .getByRole("button", { name: "Add transaction", exact: true })
    .click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual((await fetchData(page, month)).data.summary, before);
  const transfers = (
    await fetchData(page, "/transactions?month=2026-11&type=transfer")
  ).data.items;
  assert(
    transfers.some(
      (row: { amountInPaise: number; destinationAccountId: string }) =>
        row.amountInPaise === 32100 && row.destinationAccountId === "savings",
    ),
  );

  await visit(page, "/transactions");
  await page
    .getByRole("button", { name: "Add transaction", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Refund", exact: true }).click();
  const source = (
    await fetchData(
      page,
      "/transactions?type=expense&month=2026-11&search=House%20rent",
    )
  ).data.items[0];
  await dialog.getByLabel("Search original expenses").fill("House rent");
  await dialog
    .locator('select[name="originalTransactionId"]')
    .selectOption(source.id);
  await dialog.getByLabel("Transaction date").fill("2026-11-30");
  await dialog.getByLabel("Amount in rupees").fill("20000");
  const refused = page.waitForResponse(
    (reply) =>
      reply.url().endsWith("/api/v1/refunds") &&
      reply.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Add transaction", exact: true })
    .click();
  assert.equal((await refused).status(), 422);
  await dialog.getByRole("alert").waitFor();
  await dialog.getByLabel("Amount in rupees").fill("40");
  await dialog
    .getByRole("button", { name: "Add transaction", exact: true })
    .click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(
    (await fetchData(page, month)).data.summary.expenses,
    before.expenses - 4000,
  );
  report("ledger transfer and partial refund with over-refund protection");
}

try {
  await fixture.verify();
  server = fixture.app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint = server.address();
  if (!endpoint || typeof endpoint === "string")
    throw Error("Unable to start the isolated API listener.");
  ui = await preview({
    root: frontend,
    preview: {
      host: "127.0.0.1",
      port: 15173,
      strictPort: true,
      proxy: {
        "/api": {
          target: "http://127.0.0.1:" + endpoint.port,
          configure(proxy) {
            // Drop the first response after Express commits, independently of browser interception.
            proxy.on("proxyRes", (upstream, request, response) => {
              if (
                !retryProbe ||
                request.method !== "POST" ||
                request.url !== "/api/v1/transactions"
              )
                return;
              retryProbe.push({
                key: request.headers["idempotency-key"],
                status: upstream.statusCode,
                replayed: upstream.headers["idempotency-replayed"],
              });
              if (retryProbe.length === 1 && upstream.statusCode === 201) {
                upstream.resume();
                response.destroy();
              }
            });
          },
        },
      },
    },
  });
  browser = await browserType.launch({
    headless: true,
    executablePath: engine === "chromium" ? executablePath : undefined,
  });
  console.log(engine + " " + browser.version());
  const a = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const p = await a.newPage();
  const errors: string[] = [];
  p.on("pageerror", (error) => errors.push(error.message));
  await visit(p, "/accounts");
  await waitRoute(p, "Sign in");
  const first = await register(p, "browser one");
  if (new URL(p.url()).pathname !== "/") await visit(p, "/");
  await waitDashboard(p);
  assert.equal((await fetchData(p, "/transactions")).data.pagination.total, 0);
  const hashed = await fixture.db.prisma.appUser.findUniqueOrThrow({
    where: { id: first.user.id },
  });
  assert.match(hashed.password_hash, /^\$argon2id\$/);
  assert.equal(
    await p.evaluate(() => localStorage.getItem("mdft-finance")),
    null,
  );
  report("registration and redirect with empty PostgreSQL workspace");

  await visit(p, "/accounts");
  await waitRoute(p, "Accounts");
  await p.getByRole("button", { name: "Add account", exact: true }).click();
  let dialog = p.getByRole("dialog");
  await dialog.locator('input[name="name"]').fill("Browser fixture bank");
  await dialog.locator('input[name="opening"]').fill("10000");
  await dialog.getByRole("button", { name: "Save account" }).click();
  await dialog.waitFor({ state: "hidden" });
  const account = (await fetchData(p, "/accounts")).data[0].account;
  assert.equal(account.name, "Browser fixture bank");
  await visit(p, "/");
  await waitDashboard(p);
  await addExpense(p, "Browser fixture food", "500");
  const firstRow = (await fetchData(p, "/transactions")).data.items[0];
  await p.reload();
  await waitDashboard(p);
  await p.getByText("Browser fixture food", { exact: true }).waitFor();
  await visit(p, "/transactions?search=No%20matching%20fixture");
  await p.getByRole("heading", { name: "No matching transactions" }).waitFor();
  await p.getByRole("button", { name: "Clear filters", exact: true }).click();
  await p
    .getByRole("button", { name: /Browser fixture food/ })
    .first()
    .waitFor();
  const same = await browser.newContext();
  await login(await same.newPage(), first.email);
  assert.equal(
    (await same.request.get(web + "/api/v1/transactions")).status(),
    200,
  );
  await same.close();
  report(
    "account and expense persistence across refresh and another browser session",
  );
  await verifyConflictsAndRetries(p);

  const b = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
  });
  const second = await b.newPage();
  await visit(second, "/demo");
  await waitDashboard(second);
  const original = await second.evaluate(() =>
    localStorage.getItem("mdft-finance"),
  );
  assert(original);
  const migratedUser = await register(second, "browser two");
  assert.notEqual(migratedUser.user.workspaceId, first.user.workspaceId);
  assert.equal(
    (
      await second.request.get(web + "/api/v1/transactions/" + firstRow.id)
    ).status(),
    404,
  );
  await visit(second, "/settings");
  await waitRoute(second, "Settings");
  await second
    .getByRole("button", { name: "Preview browser migration" })
    .click();
  dialog = second.getByRole("dialog", { name: "Confirm browser migration" });
  await dialog.getByText("₹50,500", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "Migrate browser data" }).click();
  await dialog.waitFor({ state: "hidden" });
  await second
    .getByText("Browser data migrated.", { exact: true })
    .first()
    .waitFor();
  assert.equal(
    await second.evaluate(() => localStorage.getItem("mdft-finance")),
    original,
  );
  const baseline = (await fetchData(second, "/dashboard?month=2026-11")).data;
  assert.deepEqual(baseline.summary, {
    income: 8500000,
    regular: 3850000,
    event: 1200000,
    expenses: 5050000,
    surplus: 3450000,
  });
  assert.equal(baseline.budget.remaining, 650000);
  await second
    .getByRole("button", { name: "Preview browser migration" })
    .click();
  await second
    .getByRole("dialog")
    .getByText("This browser dataset was already migrated.")
    .waitFor();
  await second
    .getByRole("dialog")
    .getByRole("button", { name: "Migrate browser data" })
    .click();
  await second.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(
    await fixture.db.prisma.migrationRecord.count({
      where: { workspace_id: migratedUser.user.workspaceId },
    }),
    1,
  );
  report(
    "demo isolation and browser migration with November totals and replay protection",
  );

  const download = second.waitForEvent("download");
  await second.getByRole("button", { name: "Export workspace backup" }).click();
  const file = await download;
  const bytes = await readFile(await file.path());
  const exported = JSON.parse(bytes.toString("utf8"));
  assert.equal(exported.version, 3);
  assert.equal(exported.month, "2026-11");
  await visit(second, "/");
  await waitDashboard(second);
  await addExpense(second, "Migrated workspace extra food", "500");
  const updated = (await fetchData(second, "/dashboard?month=2026-11")).data;
  assert.equal(updated.summary.expenses, 5100000);
  assert.equal(updated.summary.surplus, 3400000);
  assert.equal(updated.budget.remaining, 600000);
  await visit(second, "/transactions");
  await waitRoute(second, "All Transactions");
  await second
    .getByRole("searchbox", { name: "Search transactions", exact: true })
    .fill("Migrated workspace extra food");
  await second
    .getByText("Migrated workspace extra food", { exact: true })
    .first()
    .waitFor();
  await visit(second, "/settings");
  await second.getByLabel("Choose backup file").setInputFiles({
    name: "workspace.json",
    mimeType: "application/json",
    buffer: bytes,
  });
  await second
    .getByRole("button", { name: "Preview workspace replacement" })
    .click();
  dialog = second.getByRole("dialog", { name: "Review workspace restore" });
  const passwordInput = dialog.getByLabel("Current password");
  await passwordInput.fill(demoPassword);
  await passwordInput.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  const restored = (await fetchData(second, "/dashboard?month=2026-11")).data;
  assert.deepEqual(restored.summary, baseline.summary);
  assert.equal(
    await second.evaluate(() => localStorage.getItem("mdft-finance")),
    original,
  );
  await second.getByLabel("Choose backup file").setInputFiles({
    name: "invalid.json",
    mimeType: "application/json",
    buffer: Buffer.from("bad"),
  });
  await second
    .getByRole("alert")
    .filter({ hasText: "not valid JSON" })
    .waitFor();
  report(
    "workspace backup export, recent-auth restore, and malformed-file validation",
  );

  await verifyTransfersAndRefunds(second);
  await verifyAdvancedWorkflows(second);
  await layout(second, bytes);
  const sibling = await a.newPage();
  await visit(sibling, "/");
  await waitDashboard(sibling);
  await p.bringToFront();
  await visit(p, "/settings/security");
  await waitRoute(p, "Account and security");
  await p.getByRole("button", { name: "Sign out", exact: true }).click();
  await waitRoute(p, "Sign in");
  await waitRoute(sibling, "Sign in");
  await sibling.close();
  assert.equal((await p.request.get(web + "/api/v1/workspace")).status(), 401);
  await p.goBack();
  assert.equal(
    await p.getByText("Browser fixture food", { exact: true }).count(),
    0,
  );
  assert.deepEqual(errors, []);
  report("server and cross-tab logout and protected history");

  await visit(second, "/");
  await waitDashboard(second);
  await second.waitForFunction(() =>
    Boolean(navigator.serviceWorker?.controller),
  );
  await waitDashboard(second);
  const cache = await second.evaluate(async () => {
    const keys = await caches.keys();
    const requests = await Promise.all(
      keys.map(async (key) =>
        (await (await caches.open(key)).keys()).map(
          (r) => new URL(r.url).pathname,
        ),
      ),
    );
    return requests.flat();
  });
  assert(cache.includes("/index.html"));
  assert(cache.every((path) => !path.startsWith("/api")));
  const manifest = await second.request.get(web + "/manifest.webmanifest");
  assert.equal((await manifest.json()).display, "standalone");
  if (engine === "chromium") {
    const installProfile = await chromium.launchPersistentContext("", {
      headless: true,
      executablePath,
    });
    try {
      const installPage =
        installProfile.pages()[0] ?? (await installProfile.newPage());
      await visit(installPage, "/demo");
      await waitDashboard(installPage);
      await installPage.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      const cdp = await installProfile.newCDPSession(installPage);
      const installable = await cdp.send("Page.getInstallabilityErrors");
      assert.deepEqual(installable.installabilityErrors, []);
      await cdp.detach();
    } finally {
      await installProfile.close();
    }
    report("PWA installability in a regular Chromium profile");
  }

  await second.bringToFront();
  await second
    .getByRole("button", { name: "Add transaction", exact: true })
    .first()
    .click();
  const offlineEditor = second.getByRole("dialog");
  await offlineEditor
    .getByRole("textbox", { name: "Amount in rupees" })
    .fill("1");
  await offlineEditor
    .getByRole("textbox", { name: /Merchant/ })
    .fill("Offline fixture");
  await b.setOffline(true);
  await offlineEditor
    .getByRole("button", { name: "Add transaction", exact: true })
    .click();
  await offlineEditor
    .getByRole("alert")
    .filter({ hasText: "You are offline" })
    .waitFor();
  assert.equal(
    await second.evaluate(() => localStorage.getItem("mdft-finance")),
    original,
  );
  await second.reload();
  await waitRoute(second, "Connection unavailable");
  assert.equal(
    await second
      .getByText("Migrated workspace extra food", { exact: true })
      .count(),
    0,
  );
  await visit(second, "/demo");
  await waitDashboard(second);
  await b.setOffline(false);
  assert.equal(
    (await fetchData(second, "/transactions?search=Offline%20fixture")).data
      .pagination.total,
    0,
  );
  report(
    "PWA shell caching, offline connection state, and private API cache exclusion",
  );

  await visit(second, "/");
  await waitDashboard(second);
  await second
    .getByRole("button", { name: "Add transaction", exact: true })
    .first()
    .click();
  const unavailableEditor = second.getByRole("dialog");
  await unavailableEditor
    .getByRole("textbox", { name: "Amount in rupees" })
    .fill("1");
  await unavailableEditor
    .getByRole("textbox", { name: /Merchant/ })
    .fill("Unavailable API fixture");
  const listening = server;
  await new Promise<void>((resolve, reject) => {
    listening.close((error) => (error ? reject(error) : resolve()));
  });
  server = undefined;
  assert(await second.evaluate(() => navigator.onLine));
  await unavailableEditor
    .getByRole("button", { name: "Add transaction", exact: true })
    .click();
  await unavailableEditor
    .getByRole("alert")
    .filter({ hasText: "Could not reach MD FinTrack" })
    .waitFor();
  assert.equal(
    await second.evaluate(() => localStorage.getItem("mdft-finance")),
    original,
  );
  await second.reload();
  await waitRoute(second, "Connection unavailable");

  server = fixture.app.listen(endpoint.port, "127.0.0.1");
  await once(server, "listening");
  await second.getByRole("button", { name: "Try again", exact: true }).click();
  await waitDashboard(second);
  assert.equal(
    (
      await fetchData(
        second,
        "/transactions?search=Unavailable%20API%20fixture",
      )
    ).data.pagination.total,
    0,
  );
  report(
    "stopped backend blocks private writes and reconnects without a local fallback",
  );

  const now = Date.now();
  await fixture.db.prisma.session.updateMany({
    where: { user_id: migratedUser.user.id, revoked_at: null },
    data: {
      created_at: new Date(now - 6 * 60_000),
      authenticated_at: new Date(now - 5 * 60_000),
      last_seen_at: new Date(now - 4 * 60_000),
      idle_expires_at: new Date(now - 60_000),
    },
  });
  await second
    .getByRole("link", { name: "All Transactions", exact: true })
    .click();
  await waitRoute(second, "Your session expired");
  assert.equal(
    await second.getByText("Mango Grove Hall", { exact: true }).count(),
    0,
  );
  assert.equal(
    (await second.request.get(web + "/api/v1/workspace")).status(),
    401,
  );
  report("idle session expiration clears the protected workspace");
  if (scanAccessibility) {
    assert.equal(accessibility.length, 0, accessibility.join("\n"));
    report("WCAG 2.0 and 2.1 A and AA automated accessibility checks");
  }
  await a.close();
  await b.close();
} finally {
  await browser?.close();
  await new Promise<void>((resolve) => {
    if (ui) ui.httpServer.close(() => resolve());
    else resolve();
  });
  await new Promise<void>((resolve) => {
    if (server) server.close(() => resolve());
    else resolve();
  });
  await fixture.close();
}
