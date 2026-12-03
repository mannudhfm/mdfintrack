import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { StatementMapping } from "../../../frontend/src/features/statement-import/upload-contract.js";
import { createApiFixture, demoPassword, origin } from "../support/api.js";
import { api, asset, expense, write, type Member } from "../support/finance.js";
import { workbook } from "../support/statements.js";

let suite: ReturnType<typeof createApiFixture>;
beforeEach(async () => {
  suite = createApiFixture();
  await suite.verify();
});
afterEach(async () => suite.close());

const extract = api + "/imports/extract";
const query = {
  format: "csv",
  accountId: "cash",
  institution: "Fixture Bank",
  period: "2026-11",
  type: "bank",
};
const csv = (lines: string) =>
  Buffer.from("Date,Description,Debit,Reference\n" + lines);
const fixture = csv("2026-11-13,Synthetic shop,12.34,fictional-1");

async function memberWithAccount() {
  const member = await suite.register();
  await write(member, "post", "/accounts", asset("cash", 10_000)).expect(201);
  return member;
}

function upload(
  member: Member,
  content = fixture,
  options: Partial<typeof query> = {},
) {
  return member.agent
    .post(extract)
    .query({ ...query, ...options })
    .set("Origin", origin)
    .set("X-CSRF-Token", member.csrf)
    .type("application/octet-stream")
    .send(content);
}

function review(member: Member, id: string, mapping: StatementMapping) {
  return member.agent
    .post(extract + "/" + id + "/review")
    .set("Origin", origin)
    .set("X-CSRF-Token", member.csrf)
    .send(mapping);
}

async function staged(member: Member, content = fixture) {
  const uploaded = (await upload(member, content).expect(201)).body;
  const result = (
    await review(member, uploaded.uploadId, uploaded.sheets[0].mapping).expect(
      200,
    )
  ).body;
  return { ...result, uploaded };
}

function selection(rowId: string, keepSeparate = false) {
  return {
    rowId,
    selected: true,
    keepSeparate,
    type: "expense",
    categoryId: "category-food-groceries",
  };
}

it(
  "authorizes the upload before reading data and scopes extraction, review and confirmation to the owner",
  { timeout: 20_000 },
  async () => {
    const owner = await memberWithAccount();
    const other = await memberWithAccount();
    await request(suite.app)
      .post(extract)
      .query(query)
      .type("application/octet-stream")
      .send(fixture)
      .expect(401);
    await owner.agent
      .post(extract)
      .query(query)
      .set("Origin", origin)
      .type("application/octet-stream")
      .send(fixture)
      .expect(403);
    await upload(owner, fixture, { accountId: "missing" }).expect(404);
    await upload(owner, Buffer.alloc(4 * 1024 ** 2 + 1)).expect(413);
    const { uploaded, data } = await staged(owner);
    await review(other, uploaded.uploadId, uploaded.sheets[0].mapping).expect(
      404,
    );
    await write(
      other,
      "post",
      "/imports/confirm",
      {
        previewId: data.context.previewId,
        acknowledgeIssues: false,
        rows: [selection(data.rows[0].rowId)],
      },
      1,
    ).expect(404);
    const sameWorkspaceSession = request.agent(suite.app);
    const bootstrap = await sameWorkspaceSession
      .get(api + "/auth/csrf")
      .expect(200);
    const login = await sameWorkspaceSession
      .post(api + "/auth/login")
      .set("Origin", origin)
      .set("X-CSRF-Token", bootstrap.body.csrfToken)
      .send({ email: owner.email, password: demoPassword })
      .expect(200);
    await review(
      { ...owner, agent: sameWorkspaceSession, csrf: login.body.csrfToken },
      uploaded.uploadId,
      uploaded.sheets[0].mapping,
    ).expect(404);
    await owner.agent
      .delete(extract + "/" + uploaded.uploadId)
      .set("Origin", origin)
      .set("X-CSRF-Token", owner.csrf)
      .expect(204);
    await review(owner, uploaded.uploadId, uploaded.sheets[0].mapping).expect(
      404,
    );
    expect(
      (await owner.agent.get(api + "/transactions").expect(200)).body.data
        .items,
    ).toEqual([]);
  },
);

it(
  "validates the selected XLSX sheet and enforces acknowledgement, atomic confirmation and revision",
  { timeout: 20_000 },
  async () => {
    const owner = await memberWithAccount();
    const { uploadId } = (
      await upload(owner, workbook(), { format: "xlsx" }).expect(201)
    ).body;
    const mapping: StatementMapping = {
      sheet: 1,
      header: 3,
      dateOrder: "unambiguous",
      columns: { date: 0, description: 1, debit: 2 },
    };
    await review(owner, uploadId, {
      ...mapping,
      columns: { ...mapping.columns, date: 2 },
    }).expect(422);
    const preview = (await review(owner, uploadId, mapping).expect(200)).body;
    expect(preview.data.summary.rejected).toHaveLength(1);
    const changes = [selection("sheet-2-row-4")];
    const body = {
      previewId: preview.data.context.previewId,
      acknowledgeIssues: false,
      rows: changes,
    };
    await write(owner, "post", "/imports/confirm", body, 1).expect(422);
    await write(
      owner,
      "post",
      "/imports/confirm",
      {
        ...body,
        acknowledgeIssues: true,
        rows: [...changes, selection("sheet-2-row-5")],
      },
      1,
    ).expect(422);
    await write(
      owner,
      "post",
      "/imports/confirm",
      {
        ...body,
        acknowledgeIssues: true,
        rows: [{ ...changes[0], amount: 1 }],
      },
      1,
    ).expect(422);
    expect(
      (await owner.agent.get(api + "/imports").expect(200)).body.data,
    ).toEqual([]);
    await write(
      owner,
      "post",
      "/transactions",
      expense("concurrent", 100),
      1,
    ).expect(201);
    await write(
      owner,
      "post",
      "/imports/confirm",
      { ...body, acknowledgeIssues: true },
      1,
    ).expect(412);
    await write(
      owner,
      "post",
      "/imports/confirm",
      { ...body, acknowledgeIssues: true },
      2,
    ).expect(412);
    const fresh = (await review(owner, uploadId, mapping).expect(200)).body;
    const confirm = {
      ...body,
      previewId: fresh.data.context.previewId,
      acknowledgeIssues: true,
    };
    const key = randomUUID();
    const posted = (
      await write(owner, "post", "/imports/confirm", confirm, 2, key).expect(
        201,
      )
    ).body;
    expect(posted.posted).toBe(1);
    await owner.agent
      .delete(extract + "/" + uploadId)
      .set("Origin", origin)
      .set("X-CSRF-Token", owner.csrf)
      .expect(204);
    const replay = await write(
      owner,
      "post",
      "/imports/confirm",
      confirm,
      2,
      key,
    )
      .expect(201)
      .expect("Idempotency-Replayed", "true");
    expect(replay.body).toEqual(posted);
    await write(owner, "post", "/imports/" + posted.id + "/undo", {}, 3).expect(
      200,
    );
    expect(
      (await owner.agent.get(api + "/imports").expect(200)).body.data[0]
        .undoneAt,
    ).toBeTruthy();
  },
);

it(
  "requires a decision on legitimate repeats and detects exact and overlapping confirmed sources",
  { timeout: 20_000 },
  async () => {
    const owner = await memberWithAccount();
    const repeated = csv(
      "2026-11-13,Synthetic shop,1.25,\n2026-11-13,Synthetic shop,1.25,\n2026-11-14,Synthetic fuel,2.50,fictional-2",
    );
    const { data } = await staged(owner, repeated);
    expect(
      data.rows.map(
        (row: { duplicate: { status: string } }) => row.duplicate.status,
      ),
    ).toEqual(["Possible", "Possible", "Unique"]);
    const body = {
      previewId: data.context.previewId,
      acknowledgeIssues: false,
      rows: [
        selection("sheet-1-row-2"),
        selection("sheet-1-row-3"),
        selection("sheet-1-row-4"),
      ],
    };
    await write(owner, "post", "/imports/confirm", body, 1).expect(422);
    const posted = (
      await write(
        owner,
        "post",
        "/imports/confirm",
        { ...body, rows: body.rows.map(({ rowId }) => selection(rowId, true)) },
        1,
      ).expect(201)
    ).body;
    expect(posted.posted).toBe(3);
    const exact = (await staged(owner, repeated)).data;
    expect(
      exact.rows.every(
        (row: { duplicate: { status: string } }) =>
          row.duplicate.status === "Confirmed",
      ),
    ).toBe(true);
    const overlap = (
      await staged(
        owner,
        csv(
          "2026-11-14,Synthetic fuel,2.50,fictional-2\n2026-11-13,Synthetic shop,1.25,",
        ),
      )
    ).data;
    expect(
      overlap.rows.map(
        (row: { duplicate: { status: string } }) => row.duplicate.status,
      ),
    ).toEqual(["Confirmed", "Possible"]);
  },
);
