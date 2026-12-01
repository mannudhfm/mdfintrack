# Phase 5C authentication

Registration creates an empty owner workspace, system and starter categories, and both workspace and user preference rows in one database transaction. Argon2id uses 64 MiB, three iterations, and one lane. A successful login upgrades a hash when its stored cost differs from the configured policy. Sessions carry a random 256-bit token in an HTTP-only, host-only cookie. PostgreSQL stores its SHA-256 digest. Cookies use SameSite=Lax and a root path. HTTPS enables Secure and the __Host- prefix.

A session expires after 30 minutes of inactivity or seven days from issue. Authenticated traffic refreshes the idle deadline at most once per minute. Login rotates the previous browser session. Password changes verify the current password, revoke all existing sessions, and issue a new one. Session reads and revocation use the authenticated user ID. Every private route derives the workspace from the current owner membership.

The CSRF endpoint issues a signed token bound to the session cookie or anonymous bootstrap. Send its value in X-CSRF-Token with the matching HTTP-only CSRF cookie and the exact configured Origin on each write. Registration and login require the same check. Login limits are per IP and normalized email digest. Registration and password changes have separate limits. Rate-limit counters are process-local.

Real email verification and password reset delivery are deferred. Auth audit events store action, request ID, and actor/workspace when available. Passwords, session tokens and CSRF values are excluded from audit records and logs.

Configure AUTH_ORIGIN and a random 32-byte hex AUTH_SECRET in the ignored backend environment file. Use HTTPS for production. See [local development](LOCAL_DEVELOPMENT.md) for startup and the [REST API](API.md) for the cookie and CSRF workflow.
