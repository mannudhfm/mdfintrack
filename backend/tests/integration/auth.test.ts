import { createHash, randomUUID } from "node:crypto";
import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiFixture, demoPassword, origin } from "../support/api.js";

const suite = createApiFixture();
beforeAll(suite.verify);
afterAll(suite.close);
const auth = "/api/v1/auth";

it("requires a session for every documented private route", async () => {
  const agent = request.agent(suite.app);
  const { body: spec } = await agent.get("/api/v1/openapi.json").expect(200);
  const { body: bootstrap } = await agent.get(auth + "/csrf").expect(200);
  const operations = Object.entries(
    spec.paths as Record<
      string,
      Record<"get" | "post" | "patch" | "delete", { security?: unknown[] }>
    >,
  ).flatMap(([path, methods]) =>
    (Object.keys(methods) as (keyof typeof methods)[]).flatMap((method) =>
      methods[method].security?.length ? [{ path, method }] : [],
    ),
  );
  expect(operations.length).toBeGreaterThan(60);
  for (const { path, method } of operations) {
    const response = await agent[method](path.replace(/\{[^}]+\}/g, "fixture"))
      .set("Origin", origin)
      .set("X-CSRF-Token", bootstrap.csrfToken);
    expect(response.status, method + " " + path).toBe(401);
  }
}, 30000);

it("requires origin and cookie-bound CSRF for registration and login", async () => {
  const agent = request.agent(suite.app);
  await agent
    .post(auth + "/register")
    .set("Origin", origin)
    .send({})
    .expect(403);
  const token = (await agent.get(auth + "/csrf").expect(200)).body.csrfToken;
  await agent
    .post(auth + "/login")
    .set("Origin", "https://foreign.example.test")
    .set("X-CSRF-Token", token)
    .send({})
    .expect(403);
  await request(suite.app)
    .post(auth + "/login")
    .set("Origin", origin)
    .set("X-CSRF-Token", token)
    .send({})
    .expect(403);
  await agent
    .post(auth + "/login")
    .set("Origin", origin)
    .set("X-CSRF-Token", token.replace(/.$/, token.endsWith("A") ? "B" : "A"))
    .send({})
    .expect(403);
});

it("registers an empty workspace, stores only token and password hashes, and verifies membership", async () => {
  const { agent, response, user } = await suite.register();
  const cookies = response.headers["set-cookie"] as unknown as string[];
  const sessionCookie = cookies.find((value) =>
    value.startsWith("mdft_session="),
  )!;
  expect(sessionCookie).toContain("HttpOnly");
  expect(sessionCookie).toContain("SameSite=Lax");
  expect(sessionCookie).toContain("Max-Age=86400;");
  const raw = sessionCookie.split(";")[0]!.split("=")[1]!;
  const saved = await suite.db.prisma.appUser.findUniqueOrThrow({
    where: { id: user.id },
  });
  expect(await argon2.verify(saved.password_hash, demoPassword)).toBe(true);
  const session = await suite.db.prisma.session.findFirstOrThrow({
    where: { user_id: user.id },
  });
  expect(Buffer.from(session.token_hash)).toEqual(
    createHash("sha256").update(raw).digest(),
  );
  expect(
    await suite.db.prisma.ledgerTransaction.count({
      where: { workspace_id: user.workspaceId },
    }),
  ).toBe(0);
  expect(
    await suite.db.prisma.category.count({
      where: { workspace_id: user.workspaceId },
    }),
  ).toBeGreaterThan(2);
  expect(
    await suite.db.prisma.workspacePreference.count({
      where: { workspace_id: user.workspaceId },
    }),
  ).toBe(1);
  await agent
    .get(auth + "/me")
    .expect(200)
    .expect((response) =>
      expect(response.body.user.workspaceId).toBe(user.workspaceId),
    );
  await request(suite.app)
    .get(auth + "/me")
    .expect(401);
});

it("uses generic login failures and rate limits a repeated credential", async () => {
  const agent = request.agent(suite.app);
  const token = (await agent.get(auth + "/csrf").expect(200)).body.csrfToken;
  for (let attempt = 0; attempt < 8; attempt++) {
    const failed = await agent
      .post(auth + "/login")
      .set("Origin", origin)
      .set("X-CSRF-Token", token)
      .send({
        email: "missing-auth-test@example.test",
        password: "Incorrect password",
      })
      .expect(401);
    suite.recorded(failed);
    expect(failed.body.error).toMatchObject({
      code: "INVALID_CREDENTIALS",
      message: "Email or password is incorrect.",
    });
  }
  await agent
    .post(auth + "/login")
    .set("Origin", origin)
    .set("X-CSRF-Token", token)
    .send({
      email: "missing-auth-test@example.test",
      password: "Incorrect password",
    })
    .expect(429);
}, 20000);

it("rotates login and password sessions, denies cross-user revocation and rejects expired legacy sessions", async () => {
  const a = await suite.register(),
    b = await suite.register();
  const bSessions = await b.agent.get(auth + "/sessions").expect(200);
  await a.agent
    .delete(auth + "/sessions/" + bSessions.body.sessions[0].id)
    .set("Origin", origin)
    .set("X-CSRF-Token", a.csrf)
    .expect(404);
  const old = (await a.agent.get(auth + "/sessions").expect(200)).body
    .sessions[0].id;
  const legacyHash = await argon2.hash(demoPassword, {
    memoryCost: 8192,
    timeCost: 2,
    parallelism: 1,
  });
  await suite.db.prisma.appUser.update({
    where: { id: a.user.id },
    data: { password_hash: legacyHash },
  });
  const login = await a.agent
    .post(auth + "/login")
    .set("Origin", origin)
    .set("X-CSRF-Token", a.csrf)
    .send({ email: a.email.toUpperCase(), password: demoPassword })
    .expect(200);
  const updatedHash = (
    await suite.db.prisma.appUser.findUniqueOrThrow({
      where: { id: a.user.id },
    })
  ).password_hash;
  expect(updatedHash).toContain("m=65536,t=3,p=1");
  expect(await argon2.verify(updatedHash, demoPassword)).toBe(true);
  expect(
    (await suite.db.prisma.session.findUniqueOrThrow({ where: { id: old } }))
      .revoked_at,
  ).toBeTruthy();
  await a.agent
    .post(auth + "/logout")
    .set("Origin", origin)
    .set("X-CSRF-Token", a.csrf)
    .expect(403);
  const updated = "New fixture password 9043";
  const changed = await a.agent
    .post(auth + "/change-password")
    .set("Origin", origin)
    .set("X-CSRF-Token", login.body.csrfToken)
    .send({
      currentPassword: demoPassword,
      password: updated,
      confirmPassword: updated,
    })
    .expect(200);
  const current = (await a.agent.get(auth + "/sessions").expect(200)).body
    .sessions[0].id;
  await suite.db.prisma.session.update({
    where: { id: current },
    data: {
      created_at: new Date(Date.now() - 120000),
      last_seen_at: new Date(Date.now() - 120000),
      idle_expires_at: new Date(Date.now() - 60000),
    },
  });
  await a.agent.get(auth + "/me").expect(401);
  await b.agent
    .post(auth + "/logout")
    .set("Origin", origin)
    .set("X-CSRF-Token", b.csrf)
    .expect(204);
  await b.agent.get(auth + "/me").expect(401);
  expect(changed.body.csrfToken).toBeTruthy();
}, 20000);

it("keeps idle sessions valid within 24 hours and rejects category edits after the deadline", async () => {
  const { agent, csrf, user } = await suite.register();
  const session = await suite.db.prisma.session.findFirstOrThrow({
    where: { user_id: user.id },
  });
  const day = 86_400_000;
  expect(+session.expires_at - +session.created_at).toBe(day);
  expect(session.idle_expires_at).toEqual(session.expires_at);

  const now = Date.now();
  const deadline = new Date(now + 60_000);
  const stillValid = new Date(+deadline - day);
  await suite.db.prisma.session.update({
    where: { id: session.id },
    data: {
      created_at: stillValid,
      last_seen_at: stillValid,
      authenticated_at: stillValid,
      idle_expires_at: deadline,
      expires_at: deadline,
    },
  });
  const sessions = await agent.get(auth + "/sessions").expect(200);
  expect(sessions.body.sessions[0].expires_at).toBe(deadline.toISOString());
  expect(sessions.body.sessions[0].idle_expires_at).toBe(
    deadline.toISOString(),
  );

  const { body: before } = await agent.get("/api/v1/categories").expect(200);
  const category = before.data.find(
    ({ name }: { name: string }) => name === "Housing",
  );
  expect(category).toBeDefined();
  // Legacy sessions can still have future stored deadlines after the new limit.
  await suite.db.prisma.session.update({
    where: { id: session.id },
    data: {
      created_at: new Date(now - day - 60_000),
      idle_expires_at: new Date(now + day),
      expires_at: new Date(now + day),
    },
  });
  const expired = await agent
    .patch("/api/v1/categories/" + category.id)
    .set("Origin", origin)
    .set("X-CSRF-Token", csrf)
    .set("If-Match", String(before.revision))
    .set("Idempotency-Key", randomUUID())
    .send({
      subcategories: [
        { id: randomUUID(), name: "Fixture room rent", archived: false },
      ],
    })
    .expect(401);
  expect(expired.body.error.code).toBe("AUTH_REQUIRED");
  await agent
    .post(auth + "/logout")
    .set("Origin", origin)
    .expect(401);
  const after = await suite.db.prisma.workspace.findUniqueOrThrow({
    where: { id: user.workspaceId },
  });
  expect(Number(after.revision)).toBe(before.revision);
  expect(
    await suite.db.prisma.subcategory.count({
      where: { workspace_id: user.workspaceId, name: "Fixture room rent" },
    }),
  ).toBe(0);
});
