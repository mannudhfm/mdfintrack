import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { firefox, webkit } from "playwright-core";
import { preview } from "vite";
import { createApiFixture, demoPassword } from "../support/api.js";
import { asset, write } from "../support/finance.js";
import {
  fictionalPdfPassword,
  pdfStatement,
  wrappedHeadingStatement,
} from "../support/pdf-statements.js";

const origin = "http://127.0.0.1:15174";
const fixture = createApiFixture(origin);
const types = { firefox, webkit };
const selected = process.env.MDFINTRACK_BROWSER;
if (selected && selected !== "firefox" && selected !== "webkit")
  throw new Error(
    "Choose firefox or webkit, or omit MDFINTRACK_BROWSER for both.",
  );
const engines: (keyof typeof types)[] =
  selected === "firefox" || selected === "webkit"
    ? [selected]
    : ["firefox", "webkit"];

try {
  await fixture.verify();
  const owner = await fixture.register();
  await owner.agent
    .post("/api/v1/accounts")
    .set("Origin", origin)
    .set("X-CSRF-Token", owner.csrf)
    .set("If-Match", "0")
    .set("Idempotency-Key", randomUUID())
    .send({
      ...asset("fixture-bank", 25_000),
      institution: "SBI",
      lastFour: "7890",
    })
    .expect(201);
  await write(
    owner,
    "post",
    "/accounts",
    {
      ...asset("icici", 50_000),
      name: "ICICI",
      institution: "ICICI Bank",
      lastFour: "3456",
    },
    1,
  )
    .set("Origin", origin)
    .expect(201);
  await write(
    owner,
    "post",
    "/accounts",
    {
      ...asset("icici-later", 15_000),
      name: "ICICI",
      institution: "ICICI Bank",
      lastFour: "6789",
      openingDate: "2026-12-03",
    },
    2,
  )
    .set("Origin", origin)
    .expect(201);
  const api = fixture.app.listen(0, "127.0.0.1");
  await once(api, "listening");
  try {
    const address = api.address();
    assert(address && typeof address === "object");
    const ui = await preview({
      root: fileURLToPath(new URL("../../../frontend/", import.meta.url)),
      preview: {
        host: "127.0.0.1",
        port: 15174,
        strictPort: true,
        proxy: { "/api": "http://127.0.0.1:" + address.port },
      },
    });
    try {
      const pdf = await pdfStatement({
        pages: 2,
        scan: "last",
        password: fictionalPdfPassword,
      });
      for (const name of engines) {
        console.log("Checking PDF import in " + name);
        const browser = await types[name].launch({ headless: true });
        try {
          const page = await browser.newPage({
            viewport: { width: 320, height: 820 },
            colorScheme: "dark",
          });
          const errors: string[] = [];
          page.on("pageerror", (error) => errors.push(error.message));
          await page.goto(origin + "/login");
          await page.getByLabel("Email").fill(owner.email);
          await page.getByLabel("Password", { exact: true }).fill(demoPassword);
          await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
          await page.getByRole("heading", { name: /Welcome back/ }).waitFor();
          await page.goto(origin + "/import");
          await page
            .getByRole("button", {
              name: "Upload PDF, CSV or XLSX",
              exact: true,
            })
            .click();
          await page
            .getByLabel("Select statement file", { exact: true })
            .setInputFiles({
              name: "fictional-mixed-encrypted.pdf",
              mimeType: "application/pdf",
              buffer: pdf,
            });
          await page
            .getByRole("button", { name: "Extract statement", exact: true })
            .click();
          const dialog = page.getByRole("dialog", {
            name: "Unlock statement PDF",
          });
          await dialog.waitFor({ timeout: 45_000 });
          const password = dialog.getByLabel("PDF password", { exact: true });
          await password.fill("Incorrect fictional password");
          await dialog
            .getByRole("button", { name: "Unlock PDF", exact: true })
            .click();
          await dialog
            .getByText(/Incorrect PDF password/)
            .waitFor({ timeout: 45_000 });
          assert.equal(await password.inputValue(), "");
          await password.fill(fictionalPdfPassword);
          await dialog
            .getByRole("button", { name: "Show password", exact: true })
            .click();
          assert.equal(await password.getAttribute("type"), "text");
          await dialog
            .getByRole("button", { name: "Unlock PDF", exact: true })
            .click();
          await page
            .getByText(/OCR used on pages 2/)
            .waitFor({ timeout: 55_000 });
          await page.getByText(/^Preview \d+ sample rows$/).click();
          await page
            .getByRole("region", { name: "Statement row preview" })
            .waitFor();
          assert(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          await page
            .getByRole("button", { name: /^Review \d+ transactions?$/ })
            .click();
          await page
            .getByText(/Compare each selected row with the original PDF/)
            .waitFor();
          await page
            .getByRole("button", { name: "Discard draft", exact: true })
            .click();
          await page
            .getByRole("dialog")
            .getByRole("button", { name: "Discard import", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Extract statement", exact: true })
            .waitFor();
          await page.getByLabel("Statement period").fill("2026-11");
          await page
            .getByRole("combobox", { name: /^Statement account/ })
            .selectOption("fixture-bank");
          let uploads = 0;
          let confirmations = 0;
          let uploadId: string | undefined;
          page.on("request", (request) => {
            if (request.method() !== "POST") return;
            const path = new URL(request.url()).pathname;
            if (path === "/api/v1/imports/pdf") uploads++;
            uploadId =
              /^\/api\/v1\/imports\/extract\/([^/]+)\/review$/.exec(
                path,
              )?.[1] ?? uploadId;
          });
          page.on("response", (response) => {
            if (
              new URL(response.url()).pathname === "/api/v1/imports/confirm" &&
              response.request().method() === "POST" &&
              response.status() !== 403
            )
              confirmations++;
          });
          await page
            .getByLabel("Select statement file", { exact: true })
            .setInputFiles({
              name: "fictional-wrapped-heading.pdf",
              mimeType: "application/pdf",
              buffer: await wrappedHeadingStatement(true).file,
            });
          await page
            .getByRole("button", { name: "Extract statement", exact: true })
            .click();
          await page
            .getByRole("button", {
              name: "Review 61 transactions",
              exact: true,
            })
            .waitFor({ timeout: 45_000 });
          assert.equal(
            await page.getByLabel("Header row number").isVisible(),
            false,
          );
          await page
            .getByText("Preview 7 sample rows", { exact: true })
            .click();
          await page
            .getByRole("columnheader", {
              name: "Transaction Remarks",
              exact: true,
            })
            .waitFor();
          const reviewButton = page.getByRole("button", {
            name: "Review 61 transactions",
            exact: true,
          });
          assert(await reviewButton.isDisabled());
          await page.getByText(/Possible account mismatch/).waitFor();
          await page.getByText("Reconciled", { exact: true }).waitFor();
          await page
            .getByText("25 Nov 2026 to 09 Dec 2026", { exact: true })
            .waitFor();
          const screenshots = process.env.MDFINTRACK_SCREENSHOTS;
          if (screenshots && name === "firefox") {
            await page.setViewportSize({ width: 1440, height: 900 });
            await page.locator(".statement-analysis").screenshot({
              path: join(screenshots, "check-pdf-desktop.png"),
            });
            await page.setViewportSize({ width: 320, height: 820 });
          }
          const destination = page.getByRole("combobox", {
            name: /^Destination account/,
          });
          await destination.selectOption("icici-later");
          await page
            .getByRole("checkbox", {
              name: "Use ICICI for this statement anyway",
            })
            .check();
          await reviewButton.click();
          await page.getByText(/61 of 61 normalized rows/).waitFor();
          await page
            .locator(".transaction-cards")
            .getByRole("button", { name: "Edit", exact: true })
            .first()
            .click();
          const rowReview = page.getByRole("dialog");
          await rowReview
            .getByText(/opening balance date of 03 Dec 2026/)
            .waitFor();
          assert.equal(
            await rowReview
              .getByRole("combobox", { name: "Posting account" })
              .count(),
            0,
          );
          await rowReview
            .getByRole("button", { name: "Change PDF destination" })
            .click();
          assert.equal(await destination.inputValue(), "icici-later");
          const options = await destination.locator("option").allTextContents();
          assert(
            options.some((option) =>
              /ICICI \(ending 3456\).*01 Nov 2026/.test(option),
            ),
          );
          assert(
            options.some((option) =>
              /ICICI \(ending 6789\).*03 Dec 2026/.test(option),
            ),
          );
          await destination.selectOption("icici");
          assert(await reviewButton.isEnabled());
          await reviewButton.click();
          assert.equal(uploads, 1);
          await page.getByText(/61 of 61 normalized rows/).waitFor();
          const classify = page
            .locator(".transaction-cards")
            .getByRole("combobox", { name: /^Category for/ })
            .first();
          await classify.waitFor();
          if (screenshots && name === "firefox") {
            await classify.scrollIntoViewIfNeeded();
            await page.screenshot({
              path: join(screenshots, "statement-review-mobile.png"),
            });
          }
          for (const width of [768, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            assert(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
            );
          }
          await page
            .getByRole("button", { name: "Switch to light mode" })
            .first()
            .click();
          assert.equal(
            await page.locator("html").getAttribute("data-theme"),
            "light",
          );
          if (screenshots && name === "firefox") {
            await page
              .getByRole("columnheader", { name: "Merchant", exact: true })
              .evaluate((element) =>
                element.scrollIntoView({ block: "center" }),
              );
            await page.screenshot({
              path: join(screenshots, "statement-review-desktop-light.png"),
            });
          }
          await page.setViewportSize({ width: 320, height: 820 });
          assert(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          if (name === "firefox") {
            await page
              .getByRole("combobox", { name: "Movement" })
              .selectOption("expense");
            await page
              .getByRole("button", { name: "Categorize filtered" })
              .click();
            const bulk = page.getByRole("dialog");
            await bulk
              .getByRole("combobox", { name: /^Category/ })
              .selectOption("category-food-groceries");
            await bulk
              .getByRole("button", { name: "Apply assignment" })
              .click();
            await page
              .getByRole("button", { name: "Select eligible matches" })
              .click();
            await page
              .locator(".transaction-cards")
              .getByRole("checkbox", { name: /^Select / })
              .first()
              .uncheck();
            await page.getByText(/49 selected across all pages/).waitFor();
            await page
              .getByRole("region", { name: "Saved PDF progress" })
              .getByText(/^Draft saved at /)
              .waitFor();
            // Start a fresh browser session. The wizard and its File object are gone.
            await page.context().clearCookies();
            await page.reload();
            await page.getByLabel("Email").fill(owner.email);
            await page
              .getByLabel("Password", { exact: true })
              .fill(demoPassword);
            await page
              .getByRole("button", { name: "Sign in", exact: true })
              .click();
            await page.getByText(/49 selected/).waitFor();
            await page.getByRole("button", { name: "Resume draft" }).click();
            await page
              .getByText(/49 previously selected rows are still selected/)
              .waitFor({ timeout: 60_000 })
              .catch(async (error) => {
                console.error(await page.getByRole("alert").allTextContents());
                console.error(await page.getByRole("status").allTextContents());
                console.error(
                  await page.getByRole("heading").allTextContents(),
                );
                throw error;
              });
            await page
              .getByRole("button", { name: "Review confirmation" })
              .click();
            assert(uploadId);
            const status = await page.evaluate(async (id) => {
              const bootstrap = await fetch("/api/v1/auth/csrf");
              const { csrfToken } = (await bootstrap.json()) as {
                csrfToken: string;
              };
              return (
                await fetch("/api/v1/imports/extract/" + id, {
                  method: "DELETE",
                  headers: { "X-CSRF-Token": csrfToken },
                })
              ).status;
            }, uploadId);
            assert.equal(status, 204);
            const acknowledge = page.getByRole("checkbox", {
              name: /^I reviewed the warnings/,
            });
            await acknowledge.check();
            const confirm = page.getByRole("button", {
              name: "Confirm import",
              exact: true,
            });
            await confirm.click();
            assert(await confirm.isDisabled());
            await page
              .getByRole("button", { name: "Restore statement review" })
              .click();
            await page
              .getByText(/49 previously selected rows are still selected/)
              .waitFor({ timeout: 60_000 });
            assert.equal(uploads, 1);
            assert.equal(confirmations, 1);
            await page
              .getByRole("combobox", { name: "Movement" })
              .selectOption("expense");
            assert.equal(
              await page
                .locator(".transaction-cards")
                .getByRole("combobox", { name: /^Category for/ })
                .first()
                .inputValue(),
              "category-food-groceries",
            );
            await page
              .getByRole("button", { name: "Review confirmation" })
              .click();
            assert(!(await acknowledge.isChecked()));
            await acknowledge.check();
            await confirm.click();
            await page.getByText(/49 transactions saved/).waitFor();
            assert.equal(confirmations, 2);
            const savedState = await page.evaluate(async () => {
              const response = await fetch("/api/v1/imports/saved-pdf");
              return {
                status: response.status,
                body: (await response.json()) as unknown,
              };
            });
            assert.deepEqual(savedState, { status: 200, body: null });
            console.log(
              "Resumed 49 choices after a new sign-in and preview loss, then posted once and consumed the draft",
            );
          }
          assert.deepEqual(errors, []);
          console.log(
            name +
              " " +
              browser.version() +
              " passed encrypted PDF retry, OCR, and direct review of all 61 wrapped-heading rows at 320px",
          );
        } finally {
          await browser.close();
        }
      }
    } finally {
      await new Promise<void>((resolve) =>
        ui.httpServer.close(() => resolve()),
      );
    }
  } finally {
    await new Promise<void>((resolve) => api.close(() => resolve()));
  }
} finally {
  await fixture.close();
}
