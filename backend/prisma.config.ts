import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { defineConfig } from "prisma/config";

if (existsSync(".env")) loadEnvFile(".env");
const target = process.env.MDFINTRACK_DB_TARGET ?? "development";
if (!["development", "test", "production"].includes(target))
  throw new Error("Unknown database target.");
if ((target === "production") !== (process.env.NODE_ENV === "production"))
  throw new Error(
    "Production requires an explicit production migration target.",
  );
const variable =
  target === "production"
    ? "PRODUCTION_MIGRATION_DATABASE_URL"
    : target === "test"
      ? "TEST_MIGRATION_DATABASE_URL"
      : "MIGRATION_DATABASE_URL";
const url = process.env[variable];
if (target === "production") {
  const owner = url && URL.canParse(url) ? new URL(url) : undefined;
  const runtimeUrl = process.env.DATABASE_URL;
  const runtime =
    runtimeUrl && URL.canParse(runtimeUrl) ? new URL(runtimeUrl) : undefined;
  if (
    !owner ||
    !runtime ||
    ![owner, runtime].every(
      (candidate) =>
        ["postgresql:", "postgres:"].includes(candidate.protocol) &&
        candidate.hostname &&
        candidate.username &&
        candidate.password,
    ) ||
    owner.hostname !== runtime.hostname ||
    (owner.port || "5432") !== (runtime.port || "5432") ||
    owner.pathname !== runtime.pathname ||
    decodeURIComponent(owner.username) ===
      decodeURIComponent(runtime.username) ||
    ["/", "", "/mdfintrack_dev", "/mdfintrack_test"].includes(
      decodeURIComponent(owner.pathname),
    )
  )
    throw new Error(
      "Production requires separate roles on the same database outside the development and test targets.",
    );
} else if (url) {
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
