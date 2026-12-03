# PostgreSQL backup and recovery

Workspace JSON is a portable export for one workspace. A PostgreSQL archive includes the database schema, all workspace records, sessions, and migrations. Restrict access to these archives and store them encrypted outside the repository. Use PostgreSQL 17 client utilities against this project’s major version. [PostgreSQL pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) · [PostgreSQL pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html)

## Workspace JSON size

The app accepts a JSON backup up to 10 MiB (10,485,760 bytes). The server limits the surrounding request envelope as well. Settings warns when an exported file exceeds the restore limit. The largest verified application round trip was 3,679,558 bytes with 10,000 postings. The benchmark compared the exported records with the results of both migration and restore. File size varies with metadata and ledger contents. The measured 50,000- and 100,000-posting exports exceed 10 MiB. Use the PostgreSQL archive procedure for larger recovery needs. Archives restore into a separately provisioned database and cover all workspaces. [Benchmark](PERFORMANCE.md)

Workspace restores retain explicit confirmation, recent authentication, full dataset validation, scoped revision and fingerprint checks, idempotency, and atomic replacement. Chunking would require a separately approved staging, validation, retention, and commit design.

## Create and restore an archive

From an authorized environment, set the source and recovery host, role, and database in the PowerShell variables below. Supply credentials through the approved secret mechanism. Create a separate empty recovery database first and verify the selected host, role, and database name.

```powershell
pg_dump --host $sourceHost --username $sourceOwner --dbname $sourceDatabase --format=custom --file=mdfintrack.dump
pg_restore --list mdfintrack.dump
pg_restore --host $recoveryHost --username $recoveryOwner --dbname $recoveryDatabase --single-transaction --no-owner --no-privileges mdfintrack.dump
```

Validate its migration history, row counts, ledger totals, date-only postings, and constraints before routing traffic. Apply the separately provisioned runtime role's grants and explicitly test both readiness and access to a synthetic workspace. Production restore should use a reviewed cutover, a maintenance window when needed, and the retention and RPO/RTO agreed for the deployment.

## Local drill

```powershell
docker compose --profile test up -d --wait postgres-test
npm.cmd run db:recovery-drill --prefix backend
npm.cmd run build --prefix backend
npm.cmd run test:restart --prefix backend
```

Use a dedicated test window for the last command. It briefly stops `postgres-test` to measure liveness and readiness with a real database outage. It restores the service before cleanup.

The archive drill uses only two uniquely named disposable databases on the guarded test service. It copies the schema, inserts synthetic records, dumps the source in custom format, and restores the target in one transaction. On the verified run, the 129,525-byte archive took 187 ms to dump and 231 ms to restore. The restored workspace retained revision 7, opening balance 50,000 paise, two postings totaling 19,134 paise, and posting dates 2026-11-30 and 2026-12-01. The restored amount constraint rejected an invalid update. Both scratch databases are cleaned up at exit.

The compiled backend exited with code 0 and logged graceful shutdown. After starting a new process, the same session fetched its original posting. During a deliberate test PostgreSQL outage, liveness stayed at 200 and readiness changed from 200 to 503. After restart, readiness returned 200 and the posting, workspace revision, and session were still available. The Windows runner delivers the shutdown event to the registered Node handler through IPC. Verify OS-level signal delivery on the intended deployment host.
