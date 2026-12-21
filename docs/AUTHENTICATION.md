# Authentication and browser privacy

Registration creates an empty owner workspace, system and starter categories, and both workspace and user preference rows in one database transaction. Argon2id uses 64 MiB, three iterations, and one lane. A successful login upgrades a hash when its stored cost differs from the configured policy. Sessions carry a random 256-bit token in an HTTP-only, host-only cookie. PostgreSQL stores its SHA-256 digest. Cookies use SameSite=Lax and a root path. HTTPS enables Secure and the __Host- prefix.

A new session expires 24 hours after sign-in, including during inactivity. Activity updates the last-seen timestamp at most once per minute and leaves the deadline fixed. Sessions issued under the previous policy expire by the earlier of their stored deadlines and 24 hours from creation. Login rotates the previous browser session. Password changes verify the current password, revoke all existing sessions, and issue a new one. Session reads and revocation use the authenticated user ID. Every private route derives the workspace from the current owner membership.

The signed-in UI resolves the session and workspace before rendering data. It clears private query state and aborts pending private reads and writes when the session changes. Tabs receive a session-change signal without tokens or financial data. Authenticated API traffic bypasses the service worker and uses no-store responses. The browser ledger belongs to the demo. [Full-stack architecture](FULL_STACK.md)

A protected save rejected with HTTP 401 and `AUTH_REQUIRED` redirects to sign-in. After signing in, the app returns to the page where the save was attempted. The rejected save needs a fresh submission. To diagnose a failure, open the browser's Network panel and inspect the category or other financial request. A pending request, a request with no HTTP response, or a gateway error can leave the result uncertain. While the same session and form remain open, retry the same submission so the app can reuse its idempotency key. If sign-in was required after a connection failure, check the current records before submitting again. If the response includes a request ID, use it to find the corresponding backend log entry.

Workspace restore requires recent authentication. The restore screen prompts for the current password and refreshes the current session's authentication timestamp without changing the password or revoking other sessions.

The CSRF endpoint issues a signed token bound to the session cookie or anonymous bootstrap. Send its value in X-CSRF-Token with the matching HTTP-only CSRF cookie and the exact configured Origin on each write. Registration and login require the same check. Login limits are per IP and normalized email digest. Registration and password changes have separate limits. Rate-limit counters are process-local.

Real email verification and password reset delivery are deferred. Auth audit events store action, request ID, and actor/workspace when available. Passwords, session tokens and CSRF values are excluded from audit records and logs.

Configure AUTH_ORIGIN and a random 32-byte hex AUTH_SECRET in the ignored backend environment file. Use HTTPS for production. See [local development](LOCAL_DEVELOPMENT.md) for startup and the [REST API](API.md) for the cookie and CSRF workflow.
