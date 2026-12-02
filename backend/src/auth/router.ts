import { randomBytes } from "node:crypto";
import argon2 from "argon2";
import { Router, type RequestHandler, type Response } from "express";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { ApiError, input, missing, requestId } from "../http/errors.js";
import type { ApiDocs } from "../http/openapi.js";
import {
  idleMs,
  rateLimit,
  security,
  sessionMs,
  tokenHash,
  type AuthConfig,
} from "./security.js";

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const password = z
  .string()
  .min(12)
  .max(128)
  .refine((value) => !value.includes("\0"));
const loginSchema = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});
const registerSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(80),
    email,
    password,
    confirmPassword: password,
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
  });
const passwordSchema = z
  .strictObject({
    currentPassword: z.string().min(1).max(128),
    password,
    confirmPassword: password,
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
  });
const argon = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
} as const;
const unauthorized = () =>
  new ApiError(401, "AUTH_REQUIRED", "Sign in to continue.");
const denied = () =>
  new ApiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
export const starterCategories = [
  ["category-food-groceries", "Food & groceries", "expense"],
  ["category-transport", "Transport", "expense"],
  ["category-housing", "Housing", "expense"],
  ["category-utilities", "Utilities", "expense"],
  ["category-shopping", "Shopping", "expense"],
  ["category-health", "Health", "expense"],
  ["category-entertainment", "Entertainment", "expense"],
  ["category-family-support", "Family support", "expense"],
  ["category-others", "Others", "expense"],
  ["income-salary", "Salary", "income"],
  ["income-freelance", "Freelance", "income"],
  ["income-event-contribution", "Event Contribution", "income"],
] as const;
type Actor = {
  id: string;
  workspaceId: string;
  sessionId: string;
  name: string;
  email: string;
};
export const principal = (res: Response) => res.locals.principal as Actor;
type Audit = Pick<Actor, "id" | "workspaceId">;

function audit(
  db: Prisma.TransactionClient,
  res: Response,
  action: string,
  actor?: Audit,
) {
  return db.auditLog.create({
    data: {
      request_id: requestId(res),
      actor_id: actor?.id,
      workspace_id: actor?.workspaceId,
      action,
    },
  });
}

async function issue(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const token = randomBytes(32).toString("base64url");
  await tx.session.create({
    data: {
      user_id: userId,
      token_hash: tokenHash(token),
      created_at: now,
      last_seen_at: now,
      authenticated_at: now,
      idle_expires_at: new Date(+now + idleMs),
      expires_at: new Date(+now + sessionMs),
    },
  });
  return token;
}

export function createAuth(
  db: PrismaClient,
  config: AuthConfig,
  docs: ApiDocs,
) {
  const router = Router();
  const guards = security(config);
  const limit = rateLimit();
  let dummy: Promise<string> | undefined;
  const active = async (token?: string) => {
    if (!token) return null;
    const now = new Date();
    const session = await db.session.findFirst({
      where: {
        token_hash: tokenHash(token),
        revoked_at: null,
        idle_expires_at: { gt: now },
        expires_at: { gt: now },
      },
      select: {
        id: true,
        user_id: true,
        idle_expires_at: true,
        last_seen_at: true,
        expires_at: true,
        app_user: {
          select: {
            name: true,
            email: true,
            workspace_member: { select: { workspace_id: true, role: true } },
          },
        },
      },
    });
    const membership = session?.app_user.workspace_member;
    if (!session || membership?.role !== "owner") return null;
    const actor: Actor = {
      id: session.user_id,
      workspaceId: membership.workspace_id,
      sessionId: session.id,
      name: session.app_user.name,
      email: session.app_user.email,
    };
    if (+now - +session.last_seen_at >= 60_000) {
      const updated = await db.session.updateMany({
        where: {
          id: session.id,
          revoked_at: null,
          idle_expires_at: { gt: now },
          expires_at: { gt: now },
          last_seen_at: session.last_seen_at,
        },
        data: {
          last_seen_at: now,
          idle_expires_at: new Date(
            Math.min(+now + idleMs, +session.expires_at),
          ),
        },
      });
      if (!updated.count) {
        const stillActive = await db.session.count({
          where: {
            id: session.id,
            revoked_at: null,
            idle_expires_at: { gt: now },
            expires_at: { gt: now },
          },
        });
        if (!stillActive) return null;
      }
    }
    return actor;
  };
  const requireAuth: RequestHandler = async (req, res, next) => {
    const actor = await active(guards.sessionToken(req));
    if (!actor) throw unauthorized();
    res.locals.principal = actor;
    next();
  };
  const csrfWrite: RequestHandler = (req, _res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) guards.checkCsrf(req);
    next();
  };
  router.get("/csrf", (req, res) => {
    if (req.get("origin")) guards.checkOrigin(req);
    res.json({ csrfToken: guards.csrf(res, guards.sessionToken(req)) });
  });
  router.use(csrfWrite);
  router.post("/register", async (req, res) => {
    limit("register:" + req.ip, 5);
    const body = input(registerSchema, req.body);
    const hash = await argon2.hash(body.password, argon);
    const previous = guards.sessionToken(req);
    const now = new Date();
    const result = await db.$transaction(async (tx) => {
      const user = await tx.appUser.create({
        data: { name: body.name, email: body.email, password_hash: hash },
      });
      const workspace = await tx.workspace.create({
        data: { name: body.name },
      });
      await tx.workspaceMember.create({
        data: { workspace_id: workspace.id, user_id: user.id },
      });
      await tx.workspacePreference.create({
        data: { workspace_id: workspace.id },
      });
      await tx.userPreference.create({ data: { user_id: user.id } });
      await tx.category.createMany({
        data: starterCategories.map(([id, name, kind]) => ({
          id,
          name,
          kind,
          workspace_id: workspace.id,
        })),
      });
      if (previous)
        await tx.session.updateMany({
          where: { token_hash: tokenHash(previous), revoked_at: null },
          data: { revoked_at: now },
        });
      const token = await issue(tx, user.id, now);
      await audit(tx, res, "auth.register", {
        id: user.id,
        workspaceId: workspace.id,
      });
      return {
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          workspaceId: workspace.id,
        },
      };
    });
    res.status(201).json({
      user: result.user,
      csrfToken: guards.setSession(res, result.token),
    });
  });
  router.post("/login", async (req, res) => {
    limit("login-ip:" + req.ip, 20);
    const body = input(loginSchema, req.body);
    limit("login-email:" + tokenHash(body.email).toString("hex"), 8);
    const user = await db.appUser.findUnique({
      where: { email: body.email },
      include: { workspace_member: true },
    });
    const fallback = await (dummy ??= argon2.hash(
      randomBytes(32).toString("hex"),
      argon,
    ));
    const hash = user?.password_hash ?? fallback;
    if (
      !(await argon2.verify(hash, body.password)) ||
      !user?.workspace_member ||
      user.workspace_member.role !== "owner"
    ) {
      await audit(db, res, "auth.login_failed");
      throw denied();
    }
    const workspaceId = user.workspace_member.workspace_id;
    const previous = guards.sessionToken(req);
    const now = new Date();
    const upgraded = argon2.needsRehash(hash, argon)
      ? await argon2.hash(body.password, argon)
      : undefined;
    const token = await db.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<
        { password_hash: string }[]
      >`SELECT password_hash FROM app_user WHERE id=${user.id}::uuid FOR UPDATE`;
      if (locked?.password_hash !== hash) throw denied();
      if (upgraded)
        await tx.appUser.update({
          where: { id: user.id },
          data: { password_hash: upgraded },
        });
      if (previous)
        await tx.session.updateMany({
          where: { token_hash: tokenHash(previous), revoked_at: null },
          data: { revoked_at: now },
        });
      const token = await issue(tx, user.id, now);
      await audit(tx, res, "auth.login", { id: user.id, workspaceId });
      return token;
    });
    res.json({
      user: { id: user.id, name: user.name, email: user.email, workspaceId },
      csrfToken: guards.setSession(res, token),
    });
  });
  router.use(requireAuth);
  router.get("/me", (_req, res) => {
    const { id, workspaceId, name, email } = principal(res);
    res.json({ user: { id, workspaceId, name, email } });
  });
  const reauthBody = z.strictObject({
    currentPassword: z.string().min(1).max(128),
  });
  router.post("/reauthenticate", async (req, res) => {
    const actor = principal(res);
    limit("password:" + actor.id, 5);
    const { currentPassword } = input(reauthBody, req.body);
    const user = await db.appUser.findUniqueOrThrow({
      where: { id: actor.id },
      select: { password_hash: true },
    });
    if (!(await argon2.verify(user.password_hash, currentPassword)))
      throw denied();
    const now = new Date();
    await db.$transaction(async (tx) => {
      const updated = await tx.session.updateMany({
        where: {
          id: actor.sessionId,
          user_id: actor.id,
          revoked_at: null,
          expires_at: { gt: now },
          idle_expires_at: { gt: now },
        },
        data: { authenticated_at: now },
      });
      if (!updated.count) throw unauthorized();
      await audit(tx, res, "auth.reauthenticate", actor);
    });
    res.json({ authenticatedAt: now.toISOString() });
  });
  docs.add(
    "/auth/reauthenticate",
    "post",
    "Confirm the current password before workspace replacement",
    { private: true, csrf: true, body: reauthBody },
  );
  router.post("/logout", async (_req, res) => {
    const actor = principal(res);
    await db.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { id: actor.sessionId, user_id: actor.id, revoked_at: null },
        data: { revoked_at: new Date() },
      });
      await audit(tx, res, "auth.logout", actor);
    });
    guards.clear(res);
    res.status(204).end();
  });
  router.post("/change-password", async (req, res) => {
    const actor = principal(res);
    limit("password:" + actor.id, 5);
    const body = input(passwordSchema, req.body);
    const user = await db.appUser.findUniqueOrThrow({
      where: { id: actor.id },
    });
    if (!(await argon2.verify(user.password_hash, body.currentPassword)))
      throw denied();
    const hash = await argon2.hash(body.password, argon),
      now = new Date();
    const token = await db.$transaction(async (tx) => {
      const changed = await tx.appUser.updateMany({
        where: { id: actor.id, password_hash: user.password_hash },
        data: { password_hash: hash, password_changed_at: now },
      });
      if (!changed.count) throw denied();
      await tx.session.updateMany({
        where: { user_id: actor.id, revoked_at: null },
        data: { revoked_at: now },
      });
      await audit(tx, res, "auth.password_changed", actor);
      return issue(tx, actor.id, now);
    });
    res.json({ csrfToken: guards.setSession(res, token) });
  });
  router.get("/sessions", async (_req, res) => {
    const actor = principal(res),
      now = new Date();
    const rows = await db.session.findMany({
      where: {
        user_id: actor.id,
        revoked_at: null,
        idle_expires_at: { gt: now },
        expires_at: { gt: now },
      },
      orderBy: { last_seen_at: "desc" },
      select: {
        id: true,
        created_at: true,
        last_seen_at: true,
        idle_expires_at: true,
        expires_at: true,
      },
    });
    res.json({
      sessions: rows.map((row) => ({
        ...row,
        current: row.id === actor.sessionId,
      })),
    });
  });
  router.delete("/sessions/:id", async (req, res) => {
    const actor = principal(res),
      id = input(z.uuid(), req.params.id);
    await db.$transaction(async (tx) => {
      const result = await tx.session.updateMany({
        where: { id, user_id: actor.id, revoked_at: null },
        data: { revoked_at: new Date() },
      });
      if (!result.count) throw missing();
      await audit(tx, res, "auth.session_revoked", actor);
    });
    if (id === actor.sessionId) guards.clear(res);
    res.status(204).end();
  });
  docs.add("/auth/csrf", "get", "Issue a browser-bound CSRF token");
  docs.add("/auth/register", "post", "Register an empty personal workspace", {
    body: registerSchema,
    csrf: true,
    status: 201,
  });
  docs.add("/auth/login", "post", "Start a new session", {
    body: loginSchema,
    csrf: true,
  });
  docs.add("/auth/me", "get", "Read the active user and workspace", {
    private: true,
  });
  docs.add("/auth/logout", "post", "Revoke the current session", {
    private: true,
    csrf: true,
    status: 204,
  });
  docs.add(
    "/auth/change-password",
    "post",
    "Change password and rotate sessions",
    { body: passwordSchema, private: true, csrf: true },
  );
  docs.add("/auth/sessions", "get", "List active sessions", { private: true });
  docs.add("/auth/sessions/{id}", "delete", "Revoke an owned session", {
    private: true,
    csrf: true,
    status: 204,
  });
  return { router, requireAuth, csrfWrite };
}
