import { randomUUID } from "node:crypto";
import express from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import swagger from "swagger-ui-express";
import { createAuth } from "./auth/router.js";
import type { AuthConfig } from "./auth/security.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import { errorHandler } from "./http/errors.js";
import { apiDocs } from "./http/openapi.js";
import { coreApi } from "./finance/core.js";
import { advancedApi } from "./finance/advanced.js";
import { workspaceDataApi } from "./finance/workspace-data.js";

export function createApp({
  checkDatabase,
  logger,
  development = false,
  trustLoopbackProxy = false,
  auth,
}: {
  checkDatabase: () => Promise<void>;
  logger: Logger;
  development?: boolean;
  trustLoopbackProxy?: boolean;
  auth?: AuthConfig & { db: PrismaClient; draftSecret?: string };
}) {
  const app = express();
  const docs = apiDocs();
  app.disable("x-powered-by");
  if (trustLoopbackProxy)
    app.set(
      "trust proxy",
      (address: string, hop: number) =>
        hop === 0 && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address),
    );
  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.set("X-Request-Id", requestId);
    res.once("finish", () => {
      logger.info(
        {
          requestId,
          method: req.method,
          status: res.statusCode,
          elapsedMs: Number(process.hrtime.bigint() - start) / 1_000_000,
        },
        "HTTP response",
      );
    });
    next();
  });
  app.use(helmet());
  app.use("/api/v1", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/api/v1/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/v1/ready", async (_req, res) => {
    try {
      await checkDatabase();
      res.json({ status: "ready" });
    } catch {
      logger.warn(
        { requestId: res.locals.requestId },
        "Database readiness check failed",
      );
      res.status(503).json({
        error: {
          code: "NOT_READY",
          message: "Service is not ready.",
          requestId: res.locals.requestId,
        },
      });
    }
  });
  if (auth) {
    docs.doc.components.securitySchemes.session.name = auth.secure
      ? "__Host-mdft_session"
      : "mdft_session";
    const middleware = createAuth(auth.db, auth, docs);
    app.use("/api/v1/auth", express.json({ limit: "12kb" }), middleware.router);
    app.use("/api/v1", workspaceDataApi(auth.db, middleware, docs));
    app.post(
      "/api/v1/imports/pdf/:id/password",
      middleware.requireAuth,
      middleware.csrfWrite,
      express.json({ limit: "2kb", inflate: false }),
    );
    app.post(
      "/api/v1/imports/confirm",
      middleware.requireAuth,
      middleware.csrfWrite,
      express.json({ limit: "1mb", inflate: false }),
    );
    app.patch(
      "/api/v1/imports/saved-pdf/:id",
      middleware.requireAuth,
      middleware.csrfWrite,
      express.json({ limit: "1mb", inflate: false }),
    );
    app.use(
      "/api/v1",
      express.json({ limit: "128kb" }),
      coreApi(auth.db, middleware, docs),
    );
    app.use(
      "/api/v1",
      advancedApi(
        auth.db,
        middleware,
        docs,
        logger,
        development,
        auth.draftSecret ?? auth.secret,
      ),
    );
  }
  if (development) {
    app.get("/api/v1/openapi.json", (_req, res) => res.json(docs.doc));
    app.use(
      "/docs",
      helmet.contentSecurityPolicy({
        directives: { upgradeInsecureRequests: null },
      }),
      swagger.serve,
      swagger.setup(docs.doc),
    );
  }
  app.use((_req, res) =>
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: "Resource not found.",
        requestId: res.locals.requestId,
      },
    }),
  );
  app.use(errorHandler(logger));
  return app;
}
