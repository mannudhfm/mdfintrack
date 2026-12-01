import pg from "pg";

const args = process.argv.slice(2);
const isTest = args.includes("test");
const grant = args.includes("--grant");
if (
  new Set(args).size !== args.length ||
  args.some((arg) => !["test", "--grant"].includes(arg))
)
  throw new Error("Supported arguments are 'test' and '--grant'.");
const name = isTest ? "mdfintrack_test" : "mdfintrack_dev";
const port = isTest ? "5433" : "5432";
const ownerVariable = isTest
  ? "TEST_MIGRATION_DATABASE_URL"
  : "MIGRATION_DATABASE_URL";
const appVariable = isTest ? "TEST_DATABASE_URL" : "DATABASE_URL";

function checkedUrl(variable, role) {
  const url = new URL(process.env[variable] ?? "invalid:");
  if (
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    url.hostname !== "127.0.0.1" ||
    url.port !== port ||
    url.pathname !== "/" + name ||
    url.username !== role ||
    !url.password
  )
    throw new Error("Unexpected local database configuration for " + variable);
  return url;
}

const owner = checkedUrl(ownerVariable, name);
const app = checkedUrl(appVariable, name + "_app");
const client = new pg.Client({ connectionString: owner.toString() });
try {
  await client.connect();
  const {
    rows: [identity],
  } = await client.query(
    "SELECT current_database() AS db, current_user AS role",
  );
  if (identity.db !== name || identity.role !== owner.username)
    throw new Error("Unexpected database identity.");
  const { rowCount } = await client.query(
    "SELECT 1 FROM pg_roles WHERE rolname = $1",
    [app.username],
  );
  if (rowCount === 0) {
    const { rows } = await client.query(
      "SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD %L', $1::text, $2::text) AS ddl",
      [app.username, decodeURIComponent(app.password)],
    );
    await client.query(rows[0].ddl);
  }
  const { rows } = await client.query(
    "SELECT format('GRANT CONNECT ON DATABASE %I TO %I', $1::text, $2::text) AS ddl",
    [name, app.username],
  );
  await client.query(rows[0].ddl);
  if (grant) {
    const grants = await client.query(
      "SELECT format('GRANT %s ON TABLE public.%I TO %I', CASE WHEN tablename = 'audit_log' THEN 'SELECT, INSERT' ELSE 'SELECT, INSERT, UPDATE, DELETE' END, tablename, $1::text) AS ddl FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
      [app.username],
    );
    for (const { ddl } of grants.rows) await client.query(ddl);
  }
  console.log(name + " application role is configured.");
} catch {
  console.error(
    "Database role initialization failed. Check the corresponding local environment settings.",
  );
  process.exitCode = 1;
} finally {
  await client.end();
}
