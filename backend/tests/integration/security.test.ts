import { randomUUID } from "node:crypto";
import express from "express";
import pino from "pino";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiFixture, demoPassword, origin } from "../support/api.js";
import { api, asset, expense, write } from "../support/finance.js";
import { errorHandler } from "../../src/http/errors.js";

const suite = createApiFixture();
beforeAll(suite.verify);
afterAll(suite.close);

it("returns a safe retry response when PostgreSQL cancels a slow statement", async () => {
  const app = express();
  app.get("/", async (_req, res) => {
    await suite.db.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '10ms'`;
      await tx.$queryRaw`SELECT 1 FROM pg_sleep(0.1)`;
    });
    res.sendStatus(200);
  });
  app.use(errorHandler(pino({ level: "silent" })));
  const response = await request(app).get("/").expect(503);
  expect(response.body.error).toMatchObject({
    code: "QUERY_TIMEOUT",
    message: "The database operation timed out. Try again.",
  });
});

it("uses host-bound production cookies and protects private responses from caching", async () => {
  const httpsOrigin = "https://fintrack.example";
  const production = createApiFixture(httpsOrigin, {
    secure: true,
    development: false,
  });
  try {
    await production.verify();
    const http = request(production.app);
    await http.get("/docs/").expect(404);
    await http.get(api + "/openapi.json").expect(404);
    await http
      .get(api + "/auth/csrf")
      .set("Origin", origin)
      .expect(403);
    const prepared = await http
      .get(api + "/auth/csrf")
      .set("Origin", httpsOrigin)
      .expect(200);
    const [csrf] = prepared.headers["set-cookie"] as unknown as string[];
    const registered = await http
      .post(api + "/auth/register")
      .set("Origin", httpsOrigin)
      .set("Cookie", csrf!.split(";")[0]!)
      .set("X-CSRF-Token", prepared.body.csrfToken)
      .send({
        name: "Phase 5 test security",
        email: randomUUID() + "@example.test",
        password: demoPassword,
        confirmPassword: demoPassword,
      })
      .expect(201);
    production.trackUser(registered.body.user);
    const cookies = registered.headers["set-cookie"] as unknown as string[];
    expect(cookies.map((cookie) => cookie.split("=")[0])).toEqual([
      "__Host-mdft_session",
      "__Host-mdft_csrf",
    ]);
    for (const cookie of cookies) {
      expect(cookie).toContain("Secure");
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("SameSite=Lax");
      expect(cookie).toContain("Path=/");
      expect(cookie).not.toContain("Domain=");
    }
    const privateRead = await http
      .get(api + "/workspace/view")
      .set("Cookie", cookies[0]!.split(";")[0]!)
      .expect(200);
    expect(privateRead.headers["cache-control"]).toBe("no-store");
    expect(privateRead.headers["strict-transport-security"]).toBeTruthy();
    expect(privateRead.headers["access-control-allow-origin"]).toBeUndefined();
  } finally {
    await production.close();
  }
});

it("scopes workspace IDs to the session and rejects malformed revisions and oversized writes", async () => {
  const member = await suite.register();
  const other = await suite.register();
  await member.agent
    .get(api + "/workspace")
    .query({ workspaceId: other.user.workspaceId })
    .expect(200)
    .expect(({ body }) => expect(body.data.id).toBe(member.user.workspaceId));
  await write(member, "post", "/accounts", {
    ...asset("isolated-account"),
    workspaceId: other.user.workspaceId,
    workspace_id: other.user.workspaceId,
  }).expect(201);
  await other.agent.get(api + "/accounts/isolated-account").expect(404);
  const before = await member.agent.get(api + "/workspace").expect(200);
  await member.agent
    .post(api + "/transactions")
    .set("Origin", origin)
    .set("X-CSRF-Token", member.csrf)
    .set("If-Match", '"' + String(before.body.revision))
    .set("Idempotency-Key", randomUUID())
    .send(expense("bad-revision", 100, "isolated-account"))
    .expect(422);
  const largeField = "private-marker".repeat(10_000);
  const rejected = await write(
    member,
    "post",
    "/transactions",
    { ...expense("large-request", 100, "isolated-account"), notes: largeField },
    before.body.revision,
  ).expect(413);
  expect(rejected.body.error.code).toBe("TOO_LARGE");
  expect(rejected.text).not.toContain("private-marker");
  const after = await member.agent.get(api + "/workspace/view").expect(200);
  expect(after.body.revision).toBe(before.body.revision);
  expect(after.body.data.dataset.transactions).toHaveLength(0);
});
