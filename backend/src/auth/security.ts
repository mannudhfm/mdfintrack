import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response } from "express";
import { ApiError } from "../http/errors.js";

export interface AuthConfig {
  origin: string;
  secret: string;
  secure: boolean;
}
export const sessionMs = 24 * 60 * 60_000;
export const activeSession = (now: Date) => ({
  revoked_at: null,
  created_at: { gt: new Date(+now - sessionMs) },
  // Retain the stored deadline for older sessions so expired sessions stay expired.
  idle_expires_at: { gt: now },
  expires_at: { gt: now },
});
const csrfMs = 2 * 60 * 60_000;
export const tokenHash = (value: string) =>
  createHash("sha256").update(value).digest();
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export function security(config: AuthConfig) {
  const sessionName = config.secure ? "__Host-mdft_session" : "mdft_session";
  const csrfName = config.secure ? "__Host-mdft_csrf" : "mdft_csrf";
  const options = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config.secure,
    path: "/",
  };
  function readCookie(req: Request, name: string) {
    const matches = req.headers.cookie
      ?.split(";")
      .map((entry) => entry.trim())
      .filter((entry) => entry.startsWith(name + "="));
    return matches?.length === 1
      ? matches[0]?.slice(name.length + 1)
      : undefined;
  }
  function sessionToken(req: Request) {
    const value = readCookie(req, sessionName);
    return value && tokenPattern.test(value) ? value : undefined;
  }
  const sign = (body: string, binding: string) =>
    createHmac("sha256", Buffer.from(config.secret, "hex"))
      .update(body + "." + binding)
      .digest("base64url");
  const binding = (token?: string) =>
    token ? tokenHash(token).toString("hex") : "anonymous";
  function csrf(res: Response, token?: string) {
    const body = randomBytes(24).toString("base64url") + "." + Date.now();
    const csrfToken = body + "." + sign(body, binding(token));
    res.cookie(csrfName, csrfToken, { ...options, maxAge: csrfMs });
    return csrfToken;
  }
  function checkOrigin(req: Request) {
    if (req.get("origin") !== config.origin)
      throw new ApiError(403, "ORIGIN", "Request origin is not allowed.");
  }
  function checkCsrf(req: Request) {
    checkOrigin(req);
    const sent = req.get("x-csrf-token");
    const saved = readCookie(req, csrfName);
    if (!sent || sent !== saved || !/^[\w-]{32}\.\d{13}\.[\w-]{43}$/.test(sent))
      throw new ApiError(403, "CSRF", "A valid CSRF token is required.");
    const parts = sent.split(".");
    const stamp = Number(parts[1]);
    const expected = sign(
      parts[0] + "." + parts[1],
      binding(sessionToken(req)),
    );
    if (
      stamp > Date.now() ||
      Date.now() - stamp >= csrfMs ||
      !timingSafeEqual(Buffer.from(parts[2]!), Buffer.from(expected))
    )
      throw new ApiError(403, "CSRF", "A valid CSRF token is required.");
  }
  function setSession(res: Response, token: string) {
    res.cookie(sessionName, token, { ...options, maxAge: sessionMs });
    return csrf(res, token);
  }
  function clear(res: Response) {
    res.clearCookie(sessionName, options);
    res.clearCookie(csrfName, options);
  }
  return { csrf, checkCsrf, checkOrigin, sessionToken, setSession, clear };
}

export function rateLimit(windowMs = 15 * 60_000) {
  const counts = new Map<string, { count: number; until: number }>();
  let sweep = 0;
  return (key: string, limit: number) => {
    const now = Date.now();
    if (now >= sweep) {
      for (const [name, entry] of counts)
        if (entry.until <= now) counts.delete(name);
      sweep = now + 60_000;
    }
    const entry = counts.get(key);
    if (!entry || entry.until <= now) {
      if (counts.size >= 10_000 && !entry)
        throw new ApiError(429, "RATE_LIMIT", "Try again later.");
      counts.set(key, { count: 1, until: now + windowMs });
    } else if (entry.count >= limit) {
      throw new ApiError(429, "RATE_LIMIT", "Try again later.");
    } else entry.count++;
  };
}
