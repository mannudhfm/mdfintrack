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
npm.cmd run test:integration
```

The integration tests use `TEST_DATABASE_URL` and reject a development endpoint or migration role. Fixtures roll back in PostgreSQL or clean up only workspace IDs created by the same run. Unit tests use `npm.cmd test` in `backend`.

From the project root build the frontend with `npm.cmd run build --prefix frontend` and run `npm.cmd run test:browser --prefix backend`. The runner starts a temporary same-origin preview on port 15173 and connects the API to the guarded test database. It uses installed Chromium, Chrome or Edge. Set `MDFINTRACK_CHROME_BINARY` if the browser is installed somewhere other than the standard Windows directories.

## Dependency verification

The Phase 5F–5G audit reconfirmed zero vulnerabilities in both production dependency sets and the full backend dependency set. Prisma CLI, Client, and the PostgreSQL adapter are locked at 7.10.1. The backend overrides pin Effect 3.22.5 for the Prisma configuration dependency and cross-spawn 7.1.0 for the Windows subprocess advisory. [Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw) · [cross-spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)

Phase 5E pins the frontend ESLint dependency cross-spawn to 7.1.0. The full frontend audit now reports three package entries, one moderate and two critical, across Vitest, its mocker, and Tinypool. Mocker findings affect the test tooling's file access and manual mock registration. Tinypool findings affect worker configuration and execution in the test runner. Run the configured local test suite with trusted test code and fixtures. The audit resolver proposes a breaking Vitest upgrade, which remains pending. The frontend production audit is clean. [Vitest mocker file access](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) · [Vitest mock registration](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) · [Tinypool worker options](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3) · [Tinypool run options](https://github.com/advisories/GHSA-85c8-ppgw-ccpr)

## Inspect the database and stop services

In `backend`, run `npm.cmd run db:studio -- --port 5555` and open the address printed by Prisma. The default target is development. Use Studio for inspection and use the financial API workflow for future edits so writes follow the workspace lock. Stop Studio and the backend with **Ctrl+C** in their respective terminals.

From the project root, stop either database without removing its volume.

```powershell
docker compose stop postgres
docker compose --profile test stop postgres-test
```

Use `docker compose ps` and `docker volume ls --filter label=com.docker.compose.project=mdfintrack` to inspect services and volumes. Keep the volume when stopping or recreating a service.

For a local infrastructure backup, `docker compose exec` can run `pg_dump` inside the development container. Redirect a custom-format dump inside the container, then copy it out with `docker compose cp`. Protect database dumps because they contain private records. Test `pg_restore` on an isolated database before a recovery. Signed-in application backups export and restore the workspace's financial records. [Workspace backup walkthrough](FULL_STACK.md)
