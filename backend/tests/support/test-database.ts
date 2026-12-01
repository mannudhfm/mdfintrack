import type pg from "pg";

export function testDatabaseUrl(value: string | undefined): string {
  const url = value && URL.canParse(value) ? new URL(value) : undefined;
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== "127.0.0.1" ||
    url.port !== "5433" ||
    url.pathname !== "/mdfintrack_test" ||
    url.username !== "mdfintrack_test_app" ||
    !url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Refusing integration operations outside the configured test database.",
    );
  }
  return url.toString();
}

export async function assertTestDatabase(client: pg.PoolClient) {
  const {
    rows: [row],
  } = await client.query<{
    db: string;
    role: string;
    superuser: boolean;
    version: number;
    port: number;
  }>(
    `SELECT current_database() AS db, current_user AS role, rolsuper AS superuser,
      current_setting('server_version_num')::integer AS version, inet_server_port() AS port
      FROM pg_roles WHERE rolname = current_user`,
  );
  if (
    row?.db !== "mdfintrack_test" ||
    row.role !== "mdfintrack_test_app" ||
    row.superuser ||
    row.version < 170000 ||
    row.version >= 180000 ||
    row.port !== 5432
  ) {
    throw new Error(
      "Refusing fixtures or cleanup outside the verified PostgreSQL 17 test database.",
    );
  }
}
