import argon2 from "argon2";
import express from "express";
import pino from "pino";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { readConfig } from "../../src/config/env.js";
import { errorHandler } from "../../src/http/errors.js";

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

  it("logs only recognized database diagnostics for an unexpected error", async () => {
    const lines: string[] = [];
    const diagnostics = pino({}, { write: (line: string) => lines.push(line) });
    const app = express();
    app.post("/probe", (_req, res, next) => {
      res.locals.requestId = "probe-id";
      next(
        Object.assign(new Error("private error details"), {
          code: "P2021",
          meta: {
            table: "private table details",
            driverAdapterError: { cause: { originalCode: "42P01" } },
          },
          cause: { originalCode: "private unrecognized code" },
        }),
      );
    });
    app.use(errorHandler(diagnostics));

    await request(app)
      .post("/probe")
      .expect(500, {
        error: {
          code: "INTERNAL_ERROR",
          message: "Unexpected server error.",
          requestId: "probe-id",
        },
      });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      requestId: "probe-id",
      databaseCodes: ["42P01", "P2021"],
    });
    expect(lines[0]).not.toContain("private");
  });

  it("keeps invalid environment values out of errors", () => {
    expect(() => readConfig({ DATABASE_URL: "file:secret-value" })).toThrow(
      "DATABASE_URL",
    );
    expect(() => readConfig({ DATABASE_URL: "file:secret-value" })).not.toThrow(
      "secret-value",
    );
  });

  it("uses HTTPS in production and trusts a loopback proxy only when enabled", () => {
    const environment = {
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://localhost/synthetic",
    };
    expect(() => readConfig(environment)).toThrow("AUTH_ORIGIN");
    const origin = { ...environment, AUTH_ORIGIN: "https://fintrack.example" };
    expect(readConfig(origin).TRUST_LOOPBACK_PROXY).toBe(false);
    const config = readConfig({ ...origin, TRUST_LOOPBACK_PROXY: "true" });
    const app = createApp({
      logger,
      checkDatabase: async () => {},
      trustLoopbackProxy: config.TRUST_LOOPBACK_PROXY,
    });
    const trusted = app.get("trust proxy fn") as (
      address: string,
      hop: number,
    ) => boolean;
    expect(trusted("::ffff:127.0.0.1", 0)).toBe(true);
    expect(trusted("127.0.0.1", 1)).toBe(false);
    expect(trusted("192.0.2.1", 0)).toBe(false);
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
