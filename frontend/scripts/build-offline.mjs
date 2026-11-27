import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const template = await readFile(
  new URL("./sw-template.js", import.meta.url),
  "utf8",
);
const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name !== "sw.js")
  .map((entry) => join(entry.parentPath, entry.name))
  .sort();
const urls = files.map(
  (file) => "/" + file.slice(dist.length).replaceAll("\\", "/"),
);
const hash = createHash("sha256").update(template);
for (const [index, file] of files.entries())
  hash.update(urls[index]).update(await readFile(file));
await writeFile(
  join(dist, "sw.js"),
  template
    .replace("__BUILD_ID__", hash.digest("hex").slice(0, 16))
    .replace('["__APP_FILES__"]', JSON.stringify(urls)),
);
