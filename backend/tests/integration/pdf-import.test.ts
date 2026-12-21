import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import request from "supertest";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDemoDataset } from "../../../frontend/src/features/financial/seed.js";
import type {
  PdfJobStatus,
  UploadPreview,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import { purgeExpiredSavedPdfs } from "../../src/statements/saved-pdf.js";
import { createApiFixture, demoPassword, origin } from "../support/api.js";
import { api, asset, write, type Member } from "../support/finance.js";
import {
  changingLayoutStatement,
  fictionalPdfPassword,
  pdfStatement,
  wrappedHeadingStatement,
} from "../support/pdf-statements.js";
import { workbook } from "../support/statements.js";

let suite: ReturnType<typeof createApiFixture>;
beforeEach(async () => {
  suite = createApiFixture();
  await suite.verify();
});
afterEach(async () => suite.close());
const jobs = api + "/imports/pdf";
const query = {
  accountId: "bank",
  institution: "Fixture Bank",
  period: "2026-11",
  type: "bank",
};
const start = (member: Member, file: Buffer) =>
  member.agent
    .post(jobs)
    .query(query)
    .set("Origin", origin)
    .set("X-CSRF-Token", member.csrf)
    .type("application/octet-stream")
    .send(file);

async function status(member: Member, id: string) {
  for (let count = 0; count < 100; count++) {
    const response = await member.agent.get(jobs + "/" + id).expect(200);
    const result = response.body as PdfJobStatus;
    if (result.state !== "extracting") return result;
    await delay(250);
  }
  throw new Error("PDF test job did not complete.");
}

const unlock = (member: Member, id: string, password: string) =>
  member.agent
    .post(jobs + "/" + id + "/password")
    .set("Origin", origin)
    .set("X-CSRF-Token", member.csrf)
    .send({ password });
const remove = (member: Member, id: string) =>
  member.agent
    .delete(jobs + "/" + id)
    .set("Origin", origin)
    .set("X-CSRF-Token", member.csrf);

async function createOwner() {
  const owner = await suite.register();
  await write(owner, "post", "/accounts", asset("bank", 25_000)).expect(201);
  return owner;
}

const review = (owner: Member, preview: UploadPreview) =>
  write(
    owner,
    "post",
    "/imports/extract/" + preview.uploadId + "/review",
    preview.sheets[0]!.mapping,
  );

it(
  "scopes, versions, encrypts and discards saved PDF drafts without changing the ledger",
  { timeout: 60_000 },
  async () => {
    const owner = await createOwner();
    const stranger = await suite.register();
    const draftId = randomUUID();
    const path = "/imports/saved-pdf/" + draftId;
    const file = await wrappedHeadingStatement().file;
    const response = await owner.agent
      .post(jobs)
      .query({ ...query, draftId })
      .set("Origin", origin)
      .set("X-CSRF-Token", owner.csrf)
      .set("X-Statement-Name", "Fictional.pdf")
      .type("application/octet-stream")
      .send(file)
      .expect(202);
    expect(response.body.savedDraft).toMatchObject({
      id: draftId,
      version: 0,
      selectedCount: 0,
    });
    const row = await suite.db.prisma.savedPdfDraft.findFirstOrThrow({
      where: { workspace_id: owner.user.workspaceId, id: draftId },
    });
    expect(Buffer.from(row.file_bytes).subarray(0, 5).toString()).not.toBe(
      "%PDF-",
    );
    expect(
      Buffer.from(row.review_bytes).includes(Buffer.from("Fictional.pdf")),
    ).toBe(false);
    await stranger.agent.get(api + "/imports/saved-pdf").expect(200, null);
    await stranger.agent.get(api + path + "/source").expect(404);
    await stranger.agent
      .post(api + path + "/resume")
      .set("Origin", origin)
      .set("X-CSRF-Token", stranger.csrf)
      .expect(404);
    const ready = await status(owner, response.body.id);
    if (ready.state !== "ready")
      throw Error("Saved PDF fixture did not extract");
    const { data } = (await review(owner, ready.preview).expect(200)).body;
    const rowToSave = data.rows.find(
      (item: { direction: string }) => item.direction === "debit",
    );
    const save = {
      version: 0,
      requestId: randomUUID(),
      progress: {
        accountId: "bank",
        mapping: ready.preview.sheets[0]!.mapping,
        reviewRevision: 1,
        edits: [
          {
            rowId: rowToSave.rowId,
            anchor: rowToSave.sourceAnchor,
            selected: true,
            classStatus: "Reviewed",
            type: "expense",
            categoryId: "category-food-groceries",
            subcategoryId: "",
            eventId: "",
            counterpartId: "",
            originalId: "",
            keepSeparate: false,
          },
        ],
      },
    };
    const updated = (await write(owner, "patch", path, save).expect(200)).body;
    expect(updated).toMatchObject({ version: 1, selectedCount: 1 });
    await write(owner, "patch", path, save).expect(200, updated);
    await write(owner, "patch", path, {
      ...save,
      requestId: randomUUID(),
    }).expect(409);
    await write(stranger, "patch", path, save).expect(404);
    await owner.agent
      .get(api + "/workspace")
      .expect(200)
      .expect(({ body }) => {
        expect(body.revision).toBe(1);
      });
    const second = request.agent(suite.restartApp());
    const csrf = (await second.get(api + "/auth/csrf").expect(200)).body
      .csrfToken as string;
    const login = await second
      .post(api + "/auth/login")
      .set("Origin", origin)
      .set("X-CSRF-Token", csrf)
      .send({ email: owner.email, password: demoPassword })
      .expect(200);
    const reopened = {
      ...owner,
      agent: second,
      csrf: login.body.csrfToken as string,
    };
    const resumed = (
      await write(reopened, "post", path + "/resume").expect(202)
    ).body;
    expect(resumed.review.summary).toMatchObject({
      id: draftId,
      version: 1,
      selectedCount: 1,
    });
    expect(resumed.review.progress.edits).toEqual(save.progress.edits);
    const extracted = await status(reopened, resumed.job.id);
    if (extracted.state !== "ready")
      throw Error("Restored PDF fixture did not extract");
    const restoredReview = (
      await review(reopened, extracted.preview).expect(200)
    ).body.data;
    const restoredRow = restoredReview.rows.find(
      (item: { rowId: string }) => item.rowId === rowToSave.rowId,
    );
    expect(restoredRow.sourceAnchor).toBe(rowToSave.sourceAnchor);
    await write(
      reopened,
      "post",
      "/imports/confirm",
      {
        previewId: restoredReview.context.previewId,
        savedPdfVersion: 0,
        acknowledgeIssues: true,
        rows: [
          {
            rowId: rowToSave.rowId,
            selected: true,
            type: "expense",
            categoryId: "category-food-groceries",
          },
        ],
      },
      1,
    ).expect(409);
    expect(
      await suite.db.prisma.ledgerTransaction.count({
        where: { workspace_id: owner.user.workspaceId },
      }),
    ).toBe(0);
    await write(reopened, "delete", path, { version: 0 }).expect(409);
    await write(reopened, "delete", path, { version: 1 }).expect(204);
    await reopened.agent.get(api + path + "/source").expect(404);

    const expiredId = randomUUID();
    await reopened.agent
      .post(jobs)
      .query({ ...query, draftId: expiredId })
      .set("Origin", origin)
      .set("X-CSRF-Token", reopened.csrf)
      .type("application/octet-stream")
      .send(file)
      .expect(202);
    await suite.db.prisma.savedPdfDraft.update({
      where: { workspace_id: owner.user.workspaceId, id: expiredId },
      data: { saved_at: new Date(0), expires_at: new Date(1) },
    });
    await reopened.agent.get(api + "/imports/saved-pdf").expect(200, null);
    await reopened.agent
      .get(api + "/imports/saved-pdf/" + expiredId + "/source")
      .expect(404);
    await purgeExpiredSavedPdfs(suite.db.prisma);
    expect(
      await suite.db.prisma.savedPdfDraft.count({
        where: { workspace_id: owner.user.workspaceId },
      }),
    ).toBe(0);
  },
);

it(
  "resolves a mismatched PDF destination on the same cross-month draft and excludes a reimport",
  { timeout: 60_000 },
  async () => {
    const owner = await suite.register();
    await write(owner, "post", "/accounts", {
      ...asset("bank", 25_000),
      institution: "State Bank of India",
      lastFour: "7890",
    }).expect(201);
    await write(
      owner,
      "post",
      "/accounts",
      {
        ...asset("icici", 50_000),
        institution: "ICICI Bank",
        lastFour: "3456",
      },
      1,
    ).expect(201);
    const fixture = wrappedHeadingStatement(true);
    const { id } = (await start(owner, await fixture.file).expect(202))
      .body as { id: string };
    const ready = await status(owner, id);
    if (ready.state !== "ready") throw new Error(JSON.stringify(ready));
    expect(ready.preview.analysis).toEqual({
      dateRange: { from: "2026-11-25", through: "2026-12-09" },
      statementPeriod: { from: "2026-11-25", through: "2026-12-09" },
      reconciliation: "reconciled",
    });
    const endpoint = "/imports/extract/" + ready.preview.uploadId + "/review";
    const mapping = ready.preview.sheets[0]!.mapping;
    await write(owner, "post", endpoint, mapping).expect(422);
    await write(owner, "post", endpoint, {
      ...mapping,
      destinationAccountId: "foreign",
    }).expect(422);
    const original = (
      await write(owner, "post", endpoint, {
        ...mapping,
        acknowledgeAccountMismatch: true,
      }).expect(200)
    ).body;
    expect(original.data.context.accountId).toBe("bank");

    const correct = () =>
      write(owner, "post", endpoint, {
        ...mapping,
        destinationAccountId: "icici",
      });
    const { data: reviewed, revision } = (await correct().expect(200)).body;
    expect(reviewed.context.accountId).toBe("icici");
    expect(reviewed.rows).toHaveLength(61);
    for (const [index, expected] of fixture.expected.entries()) {
      expect(reviewed.rows[index]).toMatchObject({
        date: expected.date,
        direction: expected.signedAmount < 0 ? "debit" : "credit",
        amount: Math.abs(expected.signedAmount),
        description: expected.description,
        accountId: "icici",
        type: expected.signedAmount < 0 ? "expense" : "income",
        selected: false,
        source: { page: Math.floor(index / 13) + 1 },
      });
      expect(reviewed.rows[index].reference).toBe(expected.reference);
      expect(reviewed.rows[index].rowId).toBe(original.data.rows[index].rowId);
    }

    const row = reviewed.rows[0];
    const selection = {
      previewId: reviewed.context.previewId,
      acknowledgeIssues: false,
      rows: [
        {
          rowId: row.rowId,
          selected: true,
          type: row.type,
          categoryId:
            row.type === "expense"
              ? "category-food-groceries"
              : "income-salary",
        },
      ],
    };
    const position = async (account: string) =>
      (await owner.agent.get(api + "/accounts/" + account).expect(200)).body
        .data.balance.position;
    expect(await position("icici")).toBe(50_000);
    await write(
      owner,
      "post",
      "/imports/confirm",
      {
        ...selection,
        previewId: original.data.context.previewId,
      },
      revision,
    ).expect(404);
    await write(owner, "post", "/imports/confirm", selection, revision).expect(
      201,
    );
    expect(await position("bank")).toBe(25_000);
    expect(await position("icici")).toBe(
      50_000 + fixture.expected[0]!.signedAmount,
    );
    const { data: again } = (await correct().expect(200)).body;
    expect(again.rows[0]).toMatchObject({
      duplicate: { status: "Confirmed" },
      selected: false,
    });
  },
);

it(
  "revalidates a corrected candidate in a 61-row draft and posts only the explicitly selected rows",
  { timeout: 60_000 },
  async () => {
    const owner = await createOwner();
    const balance = async () =>
      (await owner.agent.get(api + "/accounts/bank").expect(200)).body.data
        .balance.position;
    const file = await changingLayoutStatement(false, 0).file;
    const { id } = (await start(owner, file).expect(202)).body as {
      id: string;
    };
    const ready = await status(owner, id);
    if (ready.state !== "ready") throw new Error(JSON.stringify(ready));
    const { data: initial } = (await review(owner, ready.preview).expect(200))
      .body;
    expect(initial.rows).toHaveLength(60);
    expect(initial.summary).toMatchObject({
      extracted: 61,
      rejected: [{ correctable: true, raw: { date: "??", credit: "25.00" } }],
    });
    const candidate = initial.summary.rejected[0];
    const mapping = {
      ...ready.preview.sheets[0]!.mapping,
      corrections: [
        {
          row: candidate.row,
          date: "2026-11-01",
          direction: "credit",
          amount: "25.00",
          description: "Fictional movement 1 continuation",
        },
      ],
    };
    const endpoint = "/imports/extract/" + ready.preview.uploadId + "/review";
    await write(owner, "post", endpoint, {
      ...mapping,
      corrections: [{ ...mapping.corrections[0], amount: "25.001" }],
    }).expect(422);
    const { data: checked } = (
      await write(owner, "post", endpoint, mapping).expect(200)
    ).body;
    expect(checked.rows).toHaveLength(61);
    expect(checked.rows[0]).toMatchObject({
      rowId: candidate.rowId,
      amount: 2500,
      direction: "credit",
      corrected: true,
      selected: false,
    });
    expect(
      (await owner.agent.get(api + "/transactions").expect(200)).body.data
        .items,
    ).toEqual([]);
    expect(await balance()).toBe(25000);
    const selection = {
      previewId: checked.context.previewId,
      acknowledgeIssues: true,
      rows: [
        {
          rowId: candidate.rowId,
          selected: true,
          type: "income",
          categoryId: "income-salary",
        },
        {
          rowId: checked.rows[1].rowId,
          selected: true,
          type: "expense",
          categoryId: "category-food-groceries",
        },
      ],
    };
    await write(
      owner,
      "post",
      "/imports/confirm",
      { ...selection, acknowledgeIssues: false },
      1,
    ).expect(422);
    const receipt = (
      await write(owner, "post", "/imports/confirm", selection, 1).expect(201)
    ).body;
    expect(receipt).toMatchObject({ posted: 2, excluded: 59, duplicates: 0 });
    const ledger = (await owner.agent.get(api + "/transactions").expect(200))
      .body.data.items;
    expect(
      ledger.map(
        ({ amountInPaise, type }: { amountInPaise: number; type: string }) => [
          type,
          amountInPaise,
        ],
      ),
    ).toEqual(
      expect.arrayContaining([
        ["income", 2500],
        ["expense", 851],
      ]),
    );
    expect(ledger).toHaveLength(2);
    expect(await balance()).toBe(26649);
    await write(
      owner,
      "post",
      "/imports/" + receipt.id + "/undo",
      {},
      2,
    ).expect(200);
    expect(
      (await owner.agent.get(api + "/transactions").expect(200)).body.data
        .items,
    ).toEqual([]);
    expect(await balance()).toBe(25000);
  },
);

it(
  "protects encrypted jobs against cross-workspace and same-workspace session access and retries deliberately",
  { timeout: 100_000 },
  async () => {
    const owner = await createOwner();
    const other = await suite.register();
    const file = await pdfStatement({ password: fictionalPdfPassword });
    await request(suite.app)
      .post(jobs)
      .query(query)
      .type("application/octet-stream")
      .send(file)
      .expect(401);
    await start(owner, Buffer.from("not a PDF")).expect(422);
    const { id } = (await start(owner, file).expect(202)).body as {
      id: string;
    };
    await start(owner, file).expect(429);
    await other.agent.get(jobs + "/" + id).expect(404);
    await unlock(other, id, fictionalPdfPassword).expect(404);
    const otherSession = request.agent(suite.app);
    const token = (await otherSession.get(api + "/auth/csrf").expect(200)).body
      .csrfToken;
    await otherSession
      .post(api + "/auth/login")
      .set("Origin", origin)
      .set("X-CSRF-Token", token)
      .send({ email: owner.email, password: demoPassword })
      .expect(200);
    await otherSession.get(jobs + "/" + id).expect(404);
    expect(await status(owner, id)).toMatchObject({
      state: "password",
      incorrect: false,
      attemptsLeft: 3,
    });
    await unlock(owner, id, "wrong fictitious password").expect(202);
    expect(await status(owner, id)).toMatchObject({
      state: "password",
      incorrect: true,
      attemptsLeft: 2,
    });
    await unlock(owner, id, fictionalPdfPassword).expect(202);
    const ready = await status(owner, id);
    expect(ready).toMatchObject({ state: "ready" });
    if (ready.state !== "ready") throw new Error(JSON.stringify(ready));
    await review(other, ready.preview).expect(404);
    await remove(owner, id).expect(204);
    await owner.agent.get(jobs + "/" + id).expect(404);
    await review(owner, ready.preview).expect(404);
  },
);

it(
  "reviews and atomically posts PDF paise, deduplicates across formats, and safely undoes it",
  { timeout: 45_000 },
  async () => {
    const owner = await createOwner();
    const file = await pdfStatement();
    const { id } = (await start(owner, file).expect(202)).body as {
      id: string;
    };
    const ready = await status(owner, id);
    if (ready.state !== "ready") throw new Error(JSON.stringify(ready));
    const { data: preview } = (await review(owner, ready.preview).expect(200))
      .body;
    expect(preview.summary).toMatchObject({
      extracted: 1,
      rejected: [],
      warnings: [],
    });
    expect(preview.rows[0]).toMatchObject({
      amount: 1234,
      reference: "FT202601",
    });
    const command = {
      previewId: preview.context.previewId,
      acknowledgeIssues: false,
      rows: [
        {
          rowId: preview.rows[0].rowId,
          selected: true,
          type: "expense",
          rememberMerchant: true,
          categoryId: "category-food-groceries",
        },
      ],
    };
    const key = randomUUID();
    const posted = (
      await write(owner, "post", "/imports/confirm", command, 1, key).expect(
        201,
      )
    ).body;
    expect(posted).toMatchObject({ id: expect.any(String), posted: 1 });
    const replay = await write(
      owner,
      "post",
      "/imports/confirm",
      command,
      1,
      key,
    )
      .expect(201)
      .expect("Idempotency-Replayed", "true");
    expect(replay.body).toEqual(posted);
    const ledger = (await owner.agent.get(api + "/transactions").expect(200))
      .body.data.items;
    expect(ledger).toHaveLength(1);
    const { data: rules } = (
      await owner.agent.get(api + "/merchant-rules").expect(200)
    ).body;
    expect(rules).toMatchObject([
      {
        categoryId: "category-food-groceries",
        match: "fictional groceries weekly market",
      },
    ]);
    expect(ledger[0]).toMatchObject({
      amountInPaise: 1234,
      statement: {
        statementKey: expect.stringMatching(/^pdf:/),
        rowId: expect.stringMatching(/^page-1-line-\d+-text$/),
      },
    });
    const repeat = (await start(owner, file).expect(202)).body as {
      id: string;
    };
    const repeated = await status(owner, repeat.id);
    if (repeated.state !== "ready") throw new Error(JSON.stringify(repeated));
    const repeatedRow = (await review(owner, repeated.preview).expect(200)).body
      .data.rows[0];
    expect(repeatedRow).toMatchObject({
      selected: false,
      duplicate: { status: "Confirmed" },
    });
    const csv = Buffer.from(
      "Date,Description,Debit,Reference\n2026-11-01,Fictional Groceries,12.34,FT202601",
    );
    const csvPreview = (
      await owner.agent
        .post(api + "/imports/extract")
        .query({ ...query, format: "csv" })
        .set("Origin", origin)
        .set("X-CSRF-Token", owner.csrf)
        .type("application/octet-stream")
        .send(csv)
        .expect(201)
    ).body as UploadPreview;
    const duplicate = (await review(owner, csvPreview).expect(200)).body.data
      .rows[0];
    expect(duplicate).toMatchObject({
      selected: false,
      duplicate: { status: "Confirmed" },
    });
    const xlsx = workbook({
      movements: [
        ["Date", "Description", "Debit", "Reference"],
        ["2026-11-01", "Fictional Groceries", "12.34", "FT202601"],
      ],
    });
    const xlsxPreview = (
      await owner.agent
        .post(api + "/imports/extract")
        .query({ ...query, format: "xlsx" })
        .set("Origin", origin)
        .set("X-CSRF-Token", owner.csrf)
        .type("application/octet-stream")
        .send(xlsx)
        .expect(201)
    ).body as UploadPreview;
    const xlsxDuplicate = (
      await write(
        owner,
        "post",
        "/imports/extract/" + xlsxPreview.uploadId + "/review",
        xlsxPreview.sheets[1]!.mapping,
      ).expect(200)
    ).body.data.rows[0];
    expect(xlsxDuplicate).toMatchObject({
      selected: false,
      duplicate: { status: "Confirmed" },
    });
    await write(owner, "post", "/imports/" + posted.id + "/undo", {}, 2).expect(
      200,
    );
    expect(
      (await owner.agent.get(api + "/transactions").expect(200)).body.data
        .items,
    ).toEqual([]);
  },
);

it(
  "preserves the November financial benchmark across text, encrypted, scanned, CSV and XLSX imports",
  { timeout: 100_000 },
  async () => {
    const owner = await suite.register();
    const backup = { version: 3, month: "2026-11", data: createDemoDataset() };
    const bank = backup.data.accounts.find(
      ({ type, archived }) => type === "bank" && !archived,
    )!;
    const setup = { ...query, accountId: bank.id };
    const migrated = await write(owner, "post", "/workspace/data/preview", {
      mode: "migrate",
      backup,
    }).expect(200);
    await write(
      owner,
      "post",
      "/workspace/data/migrate",
      { backup, fingerprint: migrated.body.data.fingerprint },
      migrated.body.revision,
    ).expect(200);
    const before = {
      income: 8_500_000,
      regular: 3_850_000,
      event: 1_200_000,
      expenses: 5_050_000,
      surplus: 3_450_000,
    };
    const dashboard = async (updated: boolean) => {
      const response = (
        await owner.agent.get(api + "/dashboard?month=2026-11").expect(200)
      ).body;
      expect(response.data.summary).toMatchObject(
        updated
          ? {
              ...before,
              regular: 3_900_000,
              expenses: 5_100_000,
              surplus: 3_400_000,
            }
          : before,
      );
      expect(response.data.budget.remaining).toBe(updated ? 600_000 : 650_000);
      return response.revision as number;
    };
    for (const format of ["text", "encrypted", "ocr", "csv", "xlsx"] as const) {
      const revision = await dashboard(false);
      const header = ["Date", "Description", "Debit", "Reference"];
      const record = [
        "2026-11-01",
        "Fictional Groceries Weekly market",
        "500.00",
        "FT202601",
      ];
      let preview: UploadPreview;
      let job: string | undefined;
      if (format === "csv" || format === "xlsx") {
        const fixture =
          format === "xlsx"
            ? workbook({ movements: [header, record] })
            : Buffer.from(header.join(",") + "\n" + record.join(","));
        preview = (
          await owner.agent
            .post(api + "/imports/extract")
            .query({ ...setup, format })
            .set("Origin", origin)
            .set("X-CSRF-Token", owner.csrf)
            .type("application/octet-stream")
            .send(fixture)
            .expect(201)
        ).body;
      } else {
        const fixture = await pdfStatement({
          debit: 500,
          password: format === "encrypted" ? fictionalPdfPassword : undefined,
          scan: format === "ocr" ? "all" : undefined,
        });
        const started = (
          await owner.agent
            .post(jobs)
            .query(setup)
            .set("Origin", origin)
            .set("X-CSRF-Token", owner.csrf)
            .type("application/octet-stream")
            .send(fixture)
            .expect(202)
        ).body;
        const id = started.id as string;
        job = id;
        if (format === "encrypted") {
          expect((await status(owner, id)).state).toBe("password");
          await unlock(owner, id, fictionalPdfPassword).expect(202);
        }
        const ready = await status(owner, id);
        if (ready.state !== "ready") throw new Error(JSON.stringify(ready));
        preview = ready.preview;
      }
      expect(await dashboard(false)).toBe(revision);
      const sheet = preview.sheets[format === "xlsx" ? 1 : 0]!;
      const checked = (
        await write(
          owner,
          "post",
          "/imports/extract/" + preview.uploadId + "/review",
          sheet.mapping,
        ).expect(200)
      ).body.data;
      expect(checked.summary.rejected).toEqual([]);
      expect(checked.rows).toMatchObject([
        { amount: 50_000, direction: "debit", reference: "FT202601" },
      ]);
      const confirm = {
        previewId: checked.context.previewId,
        acknowledgeIssues: false,
        rows: [
          {
            rowId: checked.rows[0].rowId,
            selected: true,
            type: "expense",
            categoryId: "category-food-groceries",
          },
        ],
      };
      if (format === "ocr") {
        await write(
          owner,
          "post",
          "/imports/confirm",
          confirm,
          revision,
        ).expect(422);
        expect(await dashboard(false)).toBe(revision);
      }
      const saved = (
        await write(
          owner,
          "post",
          "/imports/confirm",
          {
            ...confirm,
            acknowledgeIssues: true,
          },
          revision,
        ).expect(201)
      ).body;
      const after = await dashboard(true);
      await write(
        owner,
        "post",
        "/imports/" + saved.id + "/undo",
        {},
        after,
      ).expect(200);
      if (job) await remove(owner, job).expect(204);
      await dashboard(false);
    }
  },
);
