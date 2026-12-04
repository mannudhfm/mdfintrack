# Security review

## PDF statement extraction

PDF jobs require the active session and matching workspace. Writes also require same-origin CSRF. The parser receives bounded bytes by IPC and runs in a separate process without inheriting API credentials. Cancellation and execution deadlines terminate that process. PDF.js rendering does not load annotations or use viewer scripting. The OCR engine reads the pinned and hash-checked English model from disk with caching disabled. Raw PDFs, passwords, extracted drafts, and raster frames have no persistent storage path.

The process boundary protects API responsiveness and makes parser termination possible. Deployment must also enforce OS-level file access, egress and resource limits. A Node V8 heap cap covers managed heap and leaves native rendering and WASM memory outside that cap. The hosted memory and adversarial-document workload remain release gates. [PDF workflow and limits](STATEMENT_IMPORT.md#pdf-mapping-and-review)

## Authentication and authorization

- Registration seeds an empty owner workspace. Login and registration normalize email and enforce input limits. Argon2id uses 64 MiB, three passes, and parallelism 1. Login uses the same public credential failure for a missing user and an incorrect password.
- A session token contains 32 random bytes. PostgreSQL stores its SHA-256 hash. PostgreSQL tests cover idle expiry, absolute expiry, password rotation, scoped revocation, and session-bound CSRF. Production uses host-bound, Secure, HTTP-only cookies with SameSite=Lax.
- Signed-in authorization resolves the workspace from the active owner membership. Request-supplied owner IDs have no authority. Each nested resource query and financial mutation stays within that workspace. Foreign keys enforce the same boundary in PostgreSQL.
- Financial writes require an idempotency key and a valid workspace revision. Phase 5H rejects half-quoted revisions. Full restore requires current-password confirmation within its recent-authentication window.
- Node trusts forwarded client addresses only when `TRUST_LOOPBACK_PROXY=true` and its immediate peer is loopback. Leave it disabled for direct access. A reverse proxy must replace inbound forwarded headers with values it controls. See [production readiness](PRODUCTION_READINESS.md).

## Input, output, and privacy

- Categorization uses an authorized workspace snapshot and the existing confirmation lock. An unchecked, excluded, or invalid row cannot write a remembered rule. The duplicate fingerprint continues to use the source attributes when a category is edited.
- The optional provider interface is disabled. Arbitrary transaction descriptions fail the curated label allowlist. An adapter would need explicit workspace consent, opaque candidate codes, confirmed usage and spend limits, and provider response validation. The current application makes no external provider requests. [Provider contract](CATEGORIZATION.md#optional-provider-contract)

- Zod selects or validates fields before writes, and user values in the SQL layer are bound parameters. Dynamic sort expressions come from fixed choices. Financial values use bounded integer paise.
- React renders financial text as text. CSV fields receive quoting and formula protection before download. API body limits are 12 KB for authentication, 128 KB for ordinary API requests, and 11 MB for the workspace data envelope. The browser accepts backup files up to 10 MiB.
- API responses use no-store. RTK Query and the CSRF token use memory. The service worker bypasses the API. Credentialed requests and cookies are same-origin.
- Helmet sets API security headers. The API sends no cross-origin access policy and verifies the exact Origin on writes. Swagger and OpenAPI are exposed only in loopback development. Logs contain the method, status, elapsed time, and request ID. Database errors, cookies, password input, fixtures, and financial payloads stay out of HTTP log fields.
- Phase 6 uses the same single exact `AUTH_ORIGIN`, session guard, and CSRF token for staging. Statement bytes stay in memory and the parser writes no temporary files. The dedicated upload limit is 4 MiB, and confirmation JSON has a 1 MiB cap. XLSX ZIP and XML processing enforces expansion, file count, sheet, row, and cell limits, and excludes active workbook content and external relationships. Mapped formulas are rejected along with their cached values.
- File reviews are short-lived and scoped to the session, workspace, destination account, and financial revision. The API revalidates confirmed rows inside the workspace-locked finance transaction. Upload and review leave the ledger unchanged. [Statement retention and limits](STATEMENT_IMPORT.md)

## Residual risks

| Severity | Risk                                                                                                                                                       | Operational control                                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Moderate | Authentication throttling is process-local. Counters reset on restart and can diverge across instances.                                                    | Require edge throttling before a multi-instance public rollout and verify per-client attribution.                          |
| Low      | Registration's success and conflict statuses can reveal whether an email is in use.                                                                        | Keep registration throttled. Review enumeration-resistant flows when email verification is in scope.                       |
| Moderate | Workspace JSON backups and database archives contain sensitive data in readable form.                                                                      | Restrict access and encrypt archives at rest. Exercise restoration to an isolated target.                                  |
| Moderate | The app trusts its restricted runtime role across workspaces. PostgreSQL foreign keys enforce references but application authorization governs visibility. | Keep runtime and migration roles separate and repeat endpoint authorization tests for new routes.                          |
| Moderate | Statement draft slots live in one API process. Authorized users can fill the shared upload and staging slots.                                              | Keep the configured bounds, route a draft to its creating process, and observe saturation before a multi-instance release. |

The frontend moved from Vitest 3.2.7 to 4.1.12. This removes Tinypool and brings in @vitest/mocker 4.1.12. The full frontend audit reported zero findings after the upgrade. Both previously observed Zod annotation warnings still occur with Zod 4.6.7 and Vite 7.3.8. Rollup removes the annotations during the build. A future compatible bundler or Zod update can be checked for corrected annotation handling. [Vitest 4 migration guide](https://v4.vitest.dev/guide/migration)
