import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const template = await readFile(
  new URL("./sw-template.js", import.meta.url),
  "utf8",
);
const rootAssets = new Set([
  "/index.html",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable.png",
]);
const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
  .sort()
  .map((file) => ({
    file,
    url: "/" + file.slice(dist.length).replaceAll("\\", "/"),
  }))
  .filter(
    ({ url }) =>
      rootAssets.has(url) || /^\/assets\/[^/]+\.(js|css|woff2?)$/i.test(url),
  );
const urls = files.map(({ url }) => url);
const hash = createHash("sha256").update(template);
for (const { file, url } of files)
  hash.update(url).update(await readFile(file));
await writeFile(
  join(dist, "sw.js"),
  template
    .replace("__BUILD_ID__", hash.digest("hex").slice(0, 16))
    .replace('["__APP_FILES__"]', JSON.stringify(urls)),
);
