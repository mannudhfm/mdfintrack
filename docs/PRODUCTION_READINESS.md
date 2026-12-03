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

## Operational acceptance

- [ ] Point the process monitor at `/api/v1/health` and the traffic router at `/api/v1/ready`. Check readiness recovery and graceful shutdown on the intended host.
- [ ] Connect structured error monitoring using request IDs. Confirm filtering for session material, secrets, and financial values before sending logs to a service.
- [ ] Review residual security findings and large-ledger performance against the intended usage. Confirm intentionally scoped browser coverage and test Safari and representative devices when available.
- [ ] Route a statement workflow to the same API process from upload through confirmation. Validate worker memory, upload saturation, and timeouts under expected demand. Document the supported generic formats and require sanitized fixtures before claiming support for particular bank layouts. [Statement import](STATEMENT_IMPORT.md)
- [ ] Sign off on deployment, rollback, and recovery ownership. [Security review](SECURITY_REVIEW.md)
