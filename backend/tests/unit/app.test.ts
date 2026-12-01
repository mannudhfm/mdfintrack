import argon2 from "argon2";
import pino from "pino";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { readConfig } from "../../src/config/env.js";

const logger = pino({ level: "silent" });
describe("backend foundation", () => {
  it("serves liveness independently of readiness and hides database errors", async () => {
    const app = createApp({
      logger,
      checkDatabase: async () => {
        throw new Error("private connection details");
      },
    });
    const health = await request(app).get("/api/v1/health").expect(200);
    expect(health.body).toEqual({ status: "ok" });
    expect(health.headers["cache-control"]).toBe("no-store");
    expect(health.headers["x-content-type-options"]).toBe("nosniff");
    const failed = await request(app).get("/api/v1/ready").expect(503);
    expect(failed.body.error).toMatchObject({
      code: "NOT_READY",
      requestId: failed.headers["x-request-id"],
    });
    expect(failed.text).not.toContain("private connection details");
    await request(app).get("/docs/").expect(404);
  });

  it("serves readiness and documents both endpoints in development", async () => {
    const app = createApp({
      logger,
      development: true,
      checkDatabase: async () => {},
    });
    await request(app).get("/api/v1/ready").expect(200, { status: "ready" });
    const docs = await request(app).get("/api/v1/openapi.json").expect(200);
    expect(Object.keys(docs.body.paths)).toHaveLength(2);
    await request(app).get("/docs/").expect(200);
  });

  it("keeps invalid environment values out of errors", () => {
    expect(() => readConfig({ DATABASE_URL: "file:secret-value" })).toThrow(
      "DATABASE_URL",
    );
    expect(() => readConfig({ DATABASE_URL: "file:secret-value" })).not.toThrow(
      "secret-value",
    );
  });

  it("loads the native Argon2id binary and verifies a hash", async () => {
    const phrase = "synthetic Windows native binary verification";
    const hash = await argon2.hash(phrase, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(await argon2.verify(hash, phrase)).toBe(true);
    expect(await argon2.verify(hash, "different")).toBe(false);
  });
});
