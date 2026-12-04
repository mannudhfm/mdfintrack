# Local full-stack development

MD FinTrack runs Express on Windows and PostgreSQL 17 in Docker Compose. Development and test PostgreSQL use separate containers, ports, credentials, runtime roles, and named volumes. Docker Desktop must be running.

## Configuration

For a new checkout, copy root `.env.example` to `.env` and `backend/.env.example` to `backend/.env`. Choose four distinct local passwords. Use the root development and test database passwords in the matching migration URLs. Use the other two passwords in the corresponding application URLs. Use URL-safe random secrets or percent-encode reserved characters in URLs. Both actual files are Git-ignored. Run `git check-ignore .env backend/.env` before staging changes.

The runtime role connects with data privileges. The migration role owns the schema. Use the dedicated local names and ports from the examples. The test fixture guard also checks the live database identity and role before writing.

Set `AUTH_SECRET` to 64 randomly generated hex characters in `backend/.env`. Generate the value locally with a cryptographic random generator. Keep the existing four database credentials when upgrading. The production configuration requires an HTTPS origin. For standalone API testing use origin `http://127.0.0.1:5000`. For the Vite web client, use `http://127.0.0.1:5173` as the backend's exact authentication origin.

## Start the development database and API

Run the first three lines from the project root. The backend imports shared domain modules from `frontend/src`, so install the frontend dependencies before building or running the API from source.

```powershell
docker compose up -d --wait postgres
npm.cmd ci --prefix frontend
cd backend
npm.cmd exec --yes --package npm@11.6.2 -- npm ci
npm.cmd run db:init
npm.cmd run db:deploy
npm.cmd run db:init -- --grant
npm.cmd run db:generate
$env:AUTH_ORIGIN = 'http://127.0.0.1:5173'
npm.cmd run dev
```

For compiled mode, run `npm.cmd run build` followed by `npm.cmd start` in `backend`. The compiled entry is `dist/backend/src/server.js`. Use an explicit `NODE_ENV=production` and HTTPS `AUTH_ORIGIN` for production configuration.

```powershell
Invoke-RestMethod http://127.0.0.1:5000/api/v1/health
Invoke-RestMethod http://127.0.0.1:5000/api/v1/ready
```

Expect `status` values `ok` and `ready`. Swagger is at `http://127.0.0.1:5000/docs/` in loopback development. Run `npm.cmd run db:status` in `backend` for development migration state. Follow the [REST API smoke test](API.md) for cookie and financial credentials.

In a second terminal at the project root, run `npm.cmd run dev --prefix frontend` and open `http://127.0.0.1:5173`. Vite forwards the relative API requests and preserves the browser Origin header. For production asset checks run `npm.cmd run build --prefix frontend`, then `npm.cmd run preview --prefix frontend` on the same port after stopping the Vite development server. Stop each web process with **Ctrl+C**.

If a tab left open across a Vite restart shows a React hook error or a failed page load, reload that tab. On Windows, **Ctrl+Shift+R** forces a refresh of previously cached modules. If the Vite process still needs to rebuild its dependency cache, stop it and run `npm.cmd run dev --prefix frontend -- --force`. These steps preserve browser demo records and the signed-in workspace.

To stop development PostgreSQL while retaining its volume, run `docker compose stop postgres` from the project root. Use `docker compose --profile test stop postgres-test` for the isolated test service.

## Start and verify the isolated test database

```powershell
docker compose --profile test up -d --wait postgres-test
cd backend
npm.cmd run db:init -- test
$env:MDFINTRACK_DB_TARGET = 'test'
npm.cmd run db:deploy
npm.cmd run db:status
Remove-Item Env:MDFINTRACK_DB_TARGET
npm.cmd run db:init -- test --grant
npm.cmd run test:integration -- --no-file-parallelism
```

The integration tests use `TEST_DATABASE_URL` and reject a development endpoint or migration role. Fixtures roll back in PostgreSQL or clean up only workspace IDs created by the same run. Run the integration and browser suites separately to avoid fixture timeouts on a busy machine. Unit tests use `npm.cmd test` in `backend`.

From the project root build the frontend with `npm.cmd run build --prefix frontend` and run `npm.cmd run test:browser --prefix backend`. The runner starts a temporary same-origin preview on port 15173 and connects the API to the guarded test database. It uses installed Chromium, Chrome or Edge. Set `MDFINTRACK_CHROME_BINARY` if the browser is installed somewhere other than the standard Windows directories.

Run `npm.cmd run test:browser --prefix backend -- --dev` to exercise cold Vite startup, transaction dialogs, and in-tab navigation with a fresh dependency cache. This mode runs the shared finance and layout workflows. PWA caching and installability are checked in production preview mode.

Run the browser engines sequentially because they share the preview port. Install Firefox and WebKit from the pinned Playwright release if needed.

```powershell
& 'backend/node_modules/.bin/playwright-core.cmd' install firefox webkit
$env:MDFINTRACK_BROWSER = 'chromium'
$env:MDFINTRACK_AXE = '1'
npm.cmd run test:browser --prefix backend
Remove-Item Env:MDFINTRACK_AXE
$env:MDFINTRACK_BROWSER = 'firefox'
npm.cmd run test:browser --prefix backend
$env:MDFINTRACK_BROWSER = 'webkit'
npm.cmd run test:browser --prefix backend
Remove-Item Env:MDFINTRACK_BROWSER
```

Run `npm.cmd run benchmark:workspace --prefix backend` against the isolated test database for synthetic performance measurements. The recovery guide lists the archive and real service restart checks. [Recovery drill](RECOVERY.md)

For PDF support, use Node.js 22.13+ or 24+ and install the locked backend dependencies for the host architecture, including Canvas and the English OCR asset. No download is triggered by an upload. Generate fictional statements with `npm.cmd run fixtures:pdf --prefix backend`. To exercise the compiled PDF worker, build the backend and run `npm.cmd run benchmark:pdf --prefix backend -- --compiled`. [PDF testing walkthrough](STATEMENT_IMPORT.md#fictional-pdf-walkthrough)

With Firefox and WebKit installed, run `npm.cmd run test:browser:pdf --prefix backend` for the encrypted PDF and OCR workflow at 320px on both engines. Set `MDFINTRACK_BROWSER` to `firefox` or `webkit` to select one. This runner uses port 15174 and the isolated PostgreSQL test fixture.

Run `npm.cmd run benchmark:categorization --prefix backend` for the labeled synthetic corpus. Add `-- --postgres` to measure review and confirmation on the guarded local test database. Check the target variables before a test run, especially after switching the local runtime to a remote database. Leave the isolated `TEST_DATABASE_URL` on the loopback test service. A remote runtime connection does not authorize migrations, fixtures, or cleanup on that host.

The browser suite tests signed-in CSV and XLSX imports using synthetic bytes. To repeat the workflow manually, start the local app on the exact configured origin and use the fictional example. This setup supports one `AUTH_ORIGIN` per process. [Statement import walkthrough](STATEMENT_IMPORT.md)

## Dependency verification

The Phase 5F–5G audit reconfirmed zero vulnerabilities in both production dependency sets and the full backend dependency set. Prisma CLI, Client, and the PostgreSQL adapter are locked at 7.10.1. The backend overrides pin Effect 3.22.5 for the Prisma configuration dependency and cross-spawn 7.1.0 for the Windows subprocess advisory. [Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw) · [cross-spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)

Phase 5H pins the frontend test runner to Vitest 4.1.12. It retains Vite 7.3.8 and the existing jsdom tests. The upgrade removed Tinypool and the three previous audit findings. Both packages passed full and runtime-only audits. Run `npm.cmd audit --prefix frontend` and `npm.cmd audit --prefix backend` for full audit trees. Repeat with `--omit=dev` for installed runtime dependencies. [Security review](SECURITY_REVIEW.md)

## Inspect the database and stop services

In `backend`, run `npm.cmd run db:studio -- --port 5555` and open the address printed by Prisma. The default target is development. Use Studio for inspection and use the financial API workflow for future edits so writes follow the workspace lock. Stop Studio and the backend with **Ctrl+C** in their respective terminals.

From the project root, stop either database without removing its volume.

```powershell
docker compose stop postgres
docker compose --profile test stop postgres-test
```

Use `docker compose ps` and `docker volume ls --filter label=com.docker.compose.project=mdfintrack` to inspect services and volumes. Keep the volume when stopping or recreating a service.

For a local infrastructure backup, `docker compose exec` can run `pg_dump` inside the development container. Redirect a custom-format dump inside the container, then copy it out with `docker compose cp`. Protect database dumps because they contain private records. Test `pg_restore` on an isolated database before a recovery. Signed-in application backups export and restore the workspace's financial records. [Workspace backup walkthrough](FULL_STACK.md)
