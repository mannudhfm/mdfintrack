import { once } from "node:events";
import pino from "pino";
import { createApp } from "./app.js";
import { readConfig } from "./config/env.js";
import { purgeExpiredSavedPdfs } from "./statements/saved-pdf.js";
import { createDatabase } from "./repositories/database.js";

async function main() {
  const config = readConfig(process.env);
  if (!config.AUTH_SECRET)
    throw new Error("Invalid environment variables: AUTH_SECRET");
  const logger = pino({
    level: config.LOG_LEVEL,
    redact: [
      "req.headers.authorization",
      "req.headers.cookie",
      'res.headers["set-cookie"]',
      "password",
      "token",
      "DATABASE_URL",
    ],
  });
  const database = createDatabase(config.DATABASE_URL);
  database.pool.on("error", () =>
    logger.warn("Idle database connection failed"),
  );
  const app = createApp({
    logger,
    trustLoopbackProxy: config.TRUST_LOOPBACK_PROXY,
    auth: {
      db: database.prisma,
      origin: config.AUTH_ORIGIN,
      secret: config.AUTH_SECRET,
      draftSecret: config.STATEMENT_DRAFT_SECRET,
      secure: config.AUTH_ORIGIN.startsWith("https://"),
    },
    development:
      config.NODE_ENV === "development" &&
      ["127.0.0.1", "::1", "localhost"].includes(config.HOST),
    checkDatabase: async () => {
      await database.prisma.$transaction((tx) => tx.$queryRaw`SELECT 1`, {
        maxWait: 1500,
        timeout: 1500,
      });
    },
  });
  const server = app.listen(config.PORT, config.HOST);
  try {
    await once(server, "listening");
  } catch {
    await database.disconnect();
    throw new Error("HTTP listener could not start.");
  }
  logger.info(
    { host: config.HOST, port: config.PORT },
    "HTTP server listening",
  );
  const purge = () => {
    void purgeExpiredSavedPdfs(database.prisma).catch(() =>
      logger.warn("Expired PDF draft cleanup could not run"),
    );
  };
  // Access checks enforce expiration independently of this cleanup interval.
  const draftCleanup = setInterval(purge, 15 * 60_000).unref();
  purge();
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    clearInterval(draftCleanup);
    const forced = setTimeout(() => process.exit(1), 8000);
    forced.unref();
    server.close((error) => {
      void database
        .disconnect()
        .then(() => {
          clearTimeout(forced);
          if (error) process.exitCode = 1;
          logger.info("Server stopped");
        })
        .catch(() => {
          process.exitCode = 1;
        });
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Backend startup failed.",
  );
  process.exitCode = 1;
});
