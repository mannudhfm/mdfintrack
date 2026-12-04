import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { firefox, webkit } from "playwright-core";
import { preview } from "vite";
import { createApiFixture, demoPassword } from "../support/api.js";
import { asset } from "../support/finance.js";
import {
  fictionalPdfPassword,
  pdfStatement,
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
    .send(asset("fixture-bank", 25_000))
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
          await page
            .getByRole("region", { name: "Statement row preview" })
            .waitFor();
          assert(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          await page
            .getByRole("button", { name: "Validate mapped rows", exact: true })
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
          assert.deepEqual(errors, []);
          console.log(
            name +
              " " +
              browser.version() +
              " passed PDF upload, encrypted retry, OCR, mapping, and discard at 320px",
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
