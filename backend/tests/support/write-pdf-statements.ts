import { mkdir, writeFile } from "node:fs/promises";
import {
  changingLayoutStatement,
  fictionalPdfPassword,
  pdfStatement,
  wrappedHeadingStatement,
} from "./pdf-statements.js";

const directory = new URL("../../../statements/", import.meta.url);
await mkdir(directory, { recursive: true });
for (const [name, options] of [
  ["fictional-text", { pages: 3 }],
  ["fictional-encrypted", { pages: 2, password: fictionalPdfPassword }],
  ["fictional-scan", { pages: 2, scan: "all" }],
  ["fictional-mixed", { pages: 2, scan: "last" }],
] as const) {
  await writeFile(
    new URL(name + ".pdf", directory),
    await pdfStatement(options),
    { flag: "wx" },
  );
}
for (const [name, fixture] of [
  ["fictional-layout-61", changingLayoutStatement()],
  ["fictional-layout-61-correction", changingLayoutStatement(false, 0)],
  ["fictional-wrapped-heading-61", wrappedHeadingStatement()],
] as const) {
  await writeFile(new URL(name + ".pdf", directory), await fixture.file, {
    flag: "wx",
  });
}
console.log(
  "Generated seven fictional statements in statements/. The fixture password is " +
    fictionalPdfPassword +
    ".",
);
