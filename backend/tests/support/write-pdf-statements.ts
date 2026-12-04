import { mkdir, writeFile } from "node:fs/promises";
import { fictionalPdfPassword, pdfStatement } from "./pdf-statements.js";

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
console.log(
  "Generated four fictional statements in statements/. The fixture password is " +
    fictionalPdfPassword +
    ".",
);
