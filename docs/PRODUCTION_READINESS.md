# Production readiness

Use this checklist for a future controlled release. Phase 5H validates local release configuration and recovery. Hosting, live traffic, and production rollout require separate approval.

## Build and configuration

- [ ] Run the complete verification in [local development](LOCAL_DEVELOPMENT.md) using a supported Node LTS version. Publish the static frontend build and the compiled Express service together. Keep a traceable build identifier.
- [ ] Terminate TLS at the reverse proxy and use the exact HTTPS origin in `AUTH_ORIGIN`. Bind the API privately and forward `/api/` to the same-origin service. Return the SPA shell only for frontend navigation.
- [ ] Set `NODE_ENV=production`, a securely generated 64-character hex `AUTH_SECRET`, and a restricted runtime database URL through secret management. Use certificate-verified database connections when PostgreSQL traffic crosses the host boundary.
- [ ] Set `TRUST_LOOPBACK_PROXY=true` only for a direct loopback proxy that replaces incoming forwarded headers with its own client address. Verify the effective rate-limit key with requests from different clients. Use edge throttling before a multi-instance rollout. [Express behind proxies](https://expressjs.com/en/guide/behind-proxies.html)
- [ ] Serve the web manifest, service worker, bundled assets, and HTTPS security headers with the intended content types and cache rules. Exercise an update from the previous release and verify the private API bypass. [Signed-in architecture](FULL_STACK.md)

## Database deployment and recovery

- [ ] Provision a migration owner and a separate least-privilege runtime role. Verify both identities against the intended production database before changes. Size the pool limit across replicas. The default is eight connections per process.
- [ ] Supply `DATABASE_URL` and `PRODUCTION_MIGRATION_DATABASE_URL` as separate deployment secrets. Run the commands below only from a reviewed production job. Validate the backup and recovery target before applying a forward migration. [Prisma 7 migrate deploy](https://www.prisma.io/docs/cli/v7/migrate/deploy)
- [ ] Configure encrypted scheduled archives, retention, access controls, RPO/RTO, and a tested restore procedure. Check the 10 MiB workspace JSON import limit against the expected ledger sizes. [Recovery procedure](RECOVERY.md)
- [ ] Validate the 10,000-posting baseline against representative production data and concurrent access. Use 50,000 postings as an extended target. Exercise database archive recovery for larger datasets before accepting them. [Local benchmarks](PERFORMANCE.md)

```powershell
$env:NODE_ENV = 'production'
$env:MDFINTRACK_DB_TARGET = 'production'
npm.cmd run db:status --prefix backend
npm.cmd run db:deploy --prefix backend
npm.cmd run db:status --prefix backend
```

### First account and registration errors

Open **Create account** on the deployed frontend to create the first user and workspace. A fresh production database has no sign-in credentials. Successful registration starts a session immediately.

If registration returns HTTP 500, use the response's `error.requestId` to locate the corresponding application log. Readiness only executes `SELECT 1`. Registration also needs the migrated application tables and write permissions for the runtime role. Run `db:status` from the reviewed production job to verify migration history. If migrations are current, check the application table privileges for the role in `DATABASE_URL`.

The backend can log recognized database codes alongside the request ID. `42P01` or `P2021` indicates a missing table, `42501` indicates insufficient privileges, and `P2028` indicates a transaction error. Share the request ID and these codes when investigating. Keep database URLs, passwords, cookies, and CSRF tokens private.

### Apply runtime grants on Neon

Use the [Neon runtime grant script](../backend/scripts/neon-runtime-permissions.sql) for `neondb` on the branch that backs the Render service. Run each section as a selection in VS Code SQLTools with **SQLTools: Run Query**. Include both dollar-quote delimiters and the final semicolon when selecting a `DO` block. [SQLTools query execution](https://vscode-sqltools.mteixeira.dev/en/features/executing-queries.html)

1. Connect directly as `migration_user` with SSL and run **A**. Confirm `neondb`, `migration_user`, and database owner `neondb_owner`. Expect `runtime_connect`, `runtime_schema_usage`, `migration_schema_usage`, and `migration_schema_create` to be true. Expect `runtime_database_create` and `runtime_schema_create` to be false.
2. If the database flags differ, run **B1** as `neondb_owner`. If the schema flags differ, run **B2** as the reported schema owner. For `pg_database_owner`, connect as `neondb_owner`. If the schema is owned by `migration_user`, use that connection for **B2**. Then rerun **A** on the `migration_user` connection. Skip both owner blocks when all flags already match.
3. Run **C** on the `migration_user` connection. The block rolls back if an expected object is missing, ownership differs, or effective grants violate the policy. If it raises an exception, keep the error text and resolve the reported grant or ownership issue before retrying.
4. Run the three **D** queries. Expect 28 ordinary application tables with read, insert, update, and delete; `audit_log` with read and insert only; and `_prisma_migrations` with all permissions shown as false. Expect `verify_refund_total`, `verify_loan_payment`, and `gen_random_uuid` to allow execute, with zero sequences in the current migration.
5. Retry **Create account** on the deployed app. A successful `POST /api/v1/auth/register` returns HTTP 201. PostgreSQL applies the grants without a backend redeploy.

Future migrations executed as `migration_user` should grant permissions explicitly on each new application table and helper function. For example, grant `USAGE` on a specific sequence if an application default calls `nextval`. Keep audit tables append-only for the runtime role and Prisma history private. Update the script's application object list when adding objects to the policy. [PostgreSQL default privileges](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html)

## Operational acceptance

- [ ] Point the process monitor at `/api/v1/health` and the traffic router at `/api/v1/ready`. Check readiness recovery and graceful shutdown on the intended host.
- [ ] Connect structured error monitoring using request IDs. Confirm filtering for session material, secrets, and financial values before sending logs to a service.
- [ ] Review residual security findings and large-ledger performance against the intended usage. Confirm intentionally scoped browser coverage and test Safari and representative devices when available.
- [ ] Route a statement workflow to the same API process from upload through confirmation. Validate worker memory, upload saturation, and timeouts under expected demand. Document the supported generic formats and require sanitized fixtures before claiming support for particular bank layouts. [Statement import](STATEMENT_IMPORT.md)
- [ ] Deploy the compiled backend and frontend from the same revision because statement review uses new draft fields. Run the fictional 61-row workflow, the corrected-candidate workflow, and the encrypted and mixed PDF workflows on a controlled deployment. Verify the worker can load its Linux Canvas binary, PDF.js assets, and local OCR model before enabling real uploads. Confirm the service resource metrics stay within its existing limit. [Render native runtimes](https://render.com/docs/native-runtimes)
- [ ] Verify the PDF child with the pinned native Canvas binary and local OCR assets on the target host. Measure combined API and worker RSS and CPU under realistic OCR load before certifying a 512 MiB deployment. Run the worker with a restricted service identity, network egress controls, and host resource limits. [PDF measurements](PERFORMANCE.md#pdf-extraction)
- [ ] Verify representative bank layouts, low-quality scans, real Safari, and physical-device interactions. Keep the 10 MiB restore cap and process-local draft and throttling behavior in the operating limits until a separately approved deployment design addresses them. Any external provider activation requires its own approval, consent, and spend-control verification. [Bank compatibility](STATEMENT_IMPORT.md#bank-compatibility)
- [ ] Sign off on deployment, rollback, and recovery ownership. [Security review](SECURITY_REVIEW.md)
