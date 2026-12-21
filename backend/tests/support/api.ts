import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { createDatabase } from "../../src/repositories/database.js";
import { assertTestDatabase, testDatabaseUrl } from "./test-database.js";

export const origin = "http://127.0.0.1:5000";
export const demoPassword = "Fixture wallet password 24501";
export function createApiFixture(
  configuredOrigin = origin,
  { secure = false, development = true } = {},
) {
  const db = createDatabase(testDatabaseUrl(process.env.TEST_DATABASE_URL));
  const users = new Map<string, string>();
  const requests = new Set<string>();
  const appConfig = {
    checkDatabase: async () => {},
    logger: pino({ level: "silent" }),
    development,
    auth: {
      db: db.prisma,
      origin: configuredOrigin,
      secret: randomBytes(32).toString("hex"),
      secure,
    },
  };
  const app = createApp(appConfig);
  async function verify() {
    const connection = await db.pool.connect();
    try {
      await assertTestDatabase(connection);
    } finally {
      connection.release();
    }
  }
  async function register() {
    const agent = request.agent(app);
    const email = randomUUID() + "@example.test";
    const bootstrap = await agent.get("/api/v1/auth/csrf").expect(200);
    const response = await agent
      .post("/api/v1/auth/register")
      .set("Origin", configuredOrigin)
      .set("X-CSRF-Token", bootstrap.body.csrfToken)
      .send({
        name: "Phase 5 test " + email.slice(0, 10),
        email,
        password: demoPassword,
        confirmPassword: demoPassword,
      })
      .expect(201);
    const user = response.body.user as { id: string; workspaceId: string };
    users.set(user.id, user.workspaceId);
    return {
      agent,
      email,
      csrf: response.body.csrfToken as string,
      user,
      response,
    };
  }
  function recorded(response: { headers: Record<string, unknown> }) {
    const id = response.headers["x-request-id"];
    if (typeof id === "string") requests.add(id);
  }
  async function close() {
    try {
      if (!users.size && !requests.size) return;
      const raw = process.env.TEST_MIGRATION_DATABASE_URL;
      const url = raw && URL.canParse(raw) ? new URL(raw) : undefined;
      if (
        !url ||
        url.origin !== "null" ||
        !["postgres:", "postgresql:"].includes(url.protocol) ||
        url.hostname !== "127.0.0.1" ||
        url.port !== "5433" ||
        url.pathname !== "/mdfintrack_test" ||
        url.username !== "mdfintrack_test" ||
        url.search ||
        url.hash
      )
        throw Error("Test cleanup requires the isolated test owner.");
      const owner = new pg.Client({ connectionString: raw });
      await owner.connect();
      try {
        const {
          rows: [identity],
        } = await owner.query("SELECT current_database() db,current_user role");
        if (
          identity.db !== "mdfintrack_test" ||
          identity.role !== "mdfintrack_test"
        )
          throw Error("Unexpected test owner database.");
        await owner.query("BEGIN");
        const related = [
          "audit_log",
          "loan_payment_leg",
          "loan_payment",
          "loan",
          "savings_allocation",
          "savings_goal",
          "recurring_occurrence",
          "recurring_item",
          "category_budget",
          "monthly_budget",
          "import_row",
          "import_batch",
          "merchant_rule",
          "ledger_transaction",
          "event_allocation",
          "vendor",
          "contribution",
          "event",
          "workspace_preference",
          "subcategory",
          "category",
          "account",
          "idempotency_record",
          "migration_record",
          "workspace_member",
        ];
        for (const [id, workspace] of users) {
          const owned = await owner.query(
            "SELECT 1 FROM workspace w JOIN workspace_member m ON m.workspace_id=w.id WHERE w.id=$1 AND m.user_id=$2 AND w.name LIKE 'Phase 5 test %'",
            [workspace, id],
          );
          if (!owned.rowCount)
            throw Error("Refusing to clean an unrecognized test workspace.");
          for (const table of related)
            await owner.query(
              "DELETE FROM " + table + " WHERE workspace_id=$1",
              [workspace],
            );
          await owner.query("DELETE FROM audit_log WHERE actor_id=$1", [id]);
          await owner.query("DELETE FROM session WHERE user_id=$1", [id]);
          await owner.query("DELETE FROM user_preference WHERE user_id=$1", [
            id,
          ]);
          await owner.query("DELETE FROM workspace WHERE id=$1", [workspace]);
          await owner.query("DELETE FROM app_user WHERE id=$1", [id]);
        }
        if (requests.size)
          await owner.query(
            "DELETE FROM audit_log WHERE request_id=ANY($1::uuid[]) AND workspace_id IS NULL",
            [[...requests]],
          );
        await owner.query("COMMIT");
      } finally {
        await owner.end();
      }
    } finally {
      await db.disconnect();
    }
  }
  return {
    app,
    restartApp: () => createApp(appConfig),
    db,
    verify,
    register,
    close,
    recorded,
    trackUser(user: { id: string; workspaceId: string }) {
      users.set(user.id, user.workspaceId);
    },
  };
}
