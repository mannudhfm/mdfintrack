import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { createApiFixture } from "../support/api.js";
import { api, asset, expense, write } from "../support/finance.js";
import { testDatabaseUrl } from "../support/test-database.js";

const project = fileURLToPath(new URL("../../../", import.meta.url));
const backend = fileURLToPath(new URL("../../", import.meta.url));
const web = "http://127.0.0.1:15177";
const db = testDatabaseUrl(process.env.TEST_DATABASE_URL);
const authSecret = randomBytes(32).toString("hex");
const fixture = createApiFixture();
let processUnderTest: ChildProcess | undefined;
let needsStart = false;
let logs = "";

function compose(...args: string[]) {
  const result = spawnSync("docker", ["compose", ...args], {
    cwd: project,
    encoding: "utf8",
    windowsHide: true,
    timeout: 60_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error("The isolated PostgreSQL service could not change state.");
}
function start() {
  logs = "";
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `process.once("message", (message) => {
          if (message === "shutdown") {
            process.emit("SIGTERM");
            process.disconnect();
          }
        });
        await import("./dist/backend/src/server.js");`,
    ],
    {
      cwd: backend,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      env: {
        ...process.env,
        DATABASE_URL: db,
        HOST: "127.0.0.1",
        PORT: "15177",
        NODE_ENV: "test",
        AUTH_ORIGIN: web,
        AUTH_SECRET: authSecret,
        LOG_LEVEL: "info",
      },
    },
  );
  child.stdout?.on("data", (chunk: Buffer) => {
    logs += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    logs += chunk.toString();
  });
  processUnderTest = child;
}
async function stop() {
  const child = processUnderTest;
  if (!child || child.exitCode !== null) return;
  const closing = once(child, "close", { signal: AbortSignal.timeout(12_000) });
  child.send("shutdown");
  const [code] = await closing;
  processUnderTest = undefined;
  assert.equal(code, 0, logs);
  assert(logs.includes("Server stopped"), logs);
}
async function status(path: string, expected: number) {
  for (let attempt = 0; attempt < 32; attempt++) {
    if (processUnderTest?.exitCode !== null)
      throw Error("Backend process stopped unexpectedly. " + logs);
    try {
      const response = await fetch(web + api + path, {
        signal: AbortSignal.timeout(4000),
      });
      const actual = response.status;
      await response.body?.cancel();
      if (actual === expected) return;
    } catch {
      // The listener can be unavailable between startup probes.
    }
    await wait(250);
  }
  throw Error(path + " did not return " + expected + ". " + logs);
}

try {
  await fixture.verify();
  const member = await fixture.register();
  await write(member, "post", "/accounts", asset("recovery-bank")).expect(201);
  await write(
    member,
    "post",
    "/transactions",
    expense("recovery-posting", 32100, "recovery-bank"),
    1,
  ).expect(201);
  const [session] = member.response.headers[
    "set-cookie"
  ] as unknown as string[];
  assert(session);
  async function posting() {
    const response = await fetch(web + api + "/transactions", {
      headers: { cookie: session!.split(";")[0]! },
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(response.status, 200);
    const restored = await response.json();
    assert.equal(restored.revision, 2);
    assert.equal(restored.data.items[0]?.amountInPaise, 32100);
    assert.equal(restored.data.items[0]?.id, "recovery-posting");
  }
  start();
  await status("/ready", 200);
  await posting();
  await stop();
  start();
  await status("/ready", 200);
  await posting();
  console.log(
    "Compiled backend restarted gracefully. The session and posting remained available.",
  );

  needsStart = true;
  compose("--profile", "test", "stop", "postgres-test");
  await status("/health", 200);
  await status("/ready", 503);
  compose("--profile", "test", "up", "-d", "--wait", "postgres-test");
  needsStart = false;
  await status("/ready", 200);
  await posting();
  console.log(
    "Readiness recovered 200 -> 503 -> 200. The PostgreSQL posting, revision and session survived.",
  );
  await stop();
} finally {
  try {
    if (needsStart)
      compose("--profile", "test", "up", "-d", "--wait", "postgres-test");
  } finally {
    try {
      await stop();
    } finally {
      processUnderTest?.kill();
      await fixture.close();
    }
  }
}
