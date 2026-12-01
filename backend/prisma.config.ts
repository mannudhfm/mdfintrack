import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { defineConfig } from "prisma/config";

if (existsSync(".env")) loadEnvFile(".env");
const target = process.env.MDFINTRACK_DB_TARGET ?? "development";
if (target !== "development" && target !== "test")
  throw new Error("Unknown database target.");
const variable =
  target === "test" ? "TEST_MIGRATION_DATABASE_URL" : "MIGRATION_DATABASE_URL";
const url = process.env[variable];
if (url) {
  const parsed = URL.canParse(url) ? new URL(url) : undefined;
  const name = target === "test" ? "mdfintrack_test" : "mdfintrack_dev";
  const port = target === "test" ? "5433" : "5432";
  if (
    !parsed ||
    !["postgresql:", "postgres:"].includes(parsed.protocol) ||
    parsed.hostname !== "127.0.0.1" ||
    parsed.port !== port ||
    parsed.pathname !== "/" + name ||
    parsed.username !== name
  )
    throw new Error("Unexpected database identity in " + variable + ".");
}
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url },
});
