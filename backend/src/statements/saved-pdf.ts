import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";
import { ApiError } from "../http/errors.js";
import type {
  StatementSpec,
  ExtractedRow,
} from "../../../frontend/src/features/statement-import/statement-fixtures.js";
import type {
  SavedPdfProgress,
  SavedPdfReview,
  SavedPdfSummary,
} from "../../../frontend/src/features/statement-import/saved-pdf-contract.js";

const retentionMs = 7 * 24 * 60 * 60_000;
const metadata = {
  id: true,
  version: true,
  digest: true,
  request_id: true,
  review_bytes: true,
  saved_at: true,
  expires_at: true,
  selected_count: true,
} as const;
type SavedState = {
  fileName: string;
  spec: StatementSpec;
  progress: SavedPdfProgress;
};
type Metadata = {
  id: string;
  version: number;
  digest: Uint8Array;
  request_id: string | null;
  review_bytes: Uint8Array;
  saved_at: Date;
  expires_at: Date;
  selected_count: number;
};

const unavailable = () =>
  new ApiError(
    404,
    "SAVED_PDF_UNAVAILABLE",
    "This saved PDF draft has expired or was removed.",
  );
const changed = () =>
  new ApiError(
    409,
    "SAVED_PDF_CHANGED",
    "The saved draft changed in another tab. Open the latest draft before saving.",
  );
const expiry = (now: Date) => new Date(now.getTime() + retentionMs);

export function savedRowAnchor(row: ExtractedRow) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        row.rowId,
        row.date,
        row.amount,
        row.direction,
        row.description,
        row.reference,
      ]),
    )
    .digest("hex");
}

export function purgeExpiredSavedPdfs(db: PrismaClient) {
  return db.$executeRaw`DELETE FROM saved_pdf_draft WHERE expires_at <= now() AND workspace_id IN (
    SELECT workspace_id FROM saved_pdf_draft WHERE expires_at <= now() ORDER BY expires_at LIMIT 100
  )`;
}

export function savedPdfs(db: PrismaClient, secret: string) {
  const key = Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(secret, "hex"),
      "",
      "mdfintrack/saved-pdf/v1",
      32,
    ),
  );
  function seal(workspace: string, id: string, kind: string, data: Buffer) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(JSON.stringify([workspace, id, kind])));
    const bytes = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
  }
  function open(
    workspace: string,
    id: string,
    kind: string,
    sealed: Uint8Array,
  ) {
    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        sealed.subarray(0, 12),
      );
      decipher.setAAD(Buffer.from(JSON.stringify([workspace, id, kind])));
      decipher.setAuthTag(sealed.subarray(12, 28));
      return Buffer.concat([
        decipher.update(sealed.subarray(28)),
        decipher.final(),
      ]);
    } catch {
      throw new ApiError(
        503,
        "SAVED_PDF_UNREADABLE",
        "The saved draft could not be opened. Contact the workspace operator or discard the draft to start over.",
      );
    }
  }
  const decode = (workspace: string, row: Metadata) =>
    JSON.parse(
      open(workspace, row.id, "review", row.review_bytes).toString("utf8"),
    ) as SavedState;
  const summary = (
    row: Metadata,
    state: { fileName: string; progress: Pick<SavedPdfProgress, "accountId"> },
  ): SavedPdfSummary => ({
    id: row.id,
    version: row.version,
    fileName: state.fileName,
    accountId: state.progress.accountId,
    selectedCount: row.selected_count,
    savedAt: row.saved_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
  });
  function view(workspace: string, row: Metadata): SavedPdfReview {
    const state = decode(workspace, row);
    return {
      summary: summary(row, state),
      spec: state.spec,
      progress: state.progress,
    };
  }
  async function current(workspace: string, id?: string) {
    return db.savedPdfDraft.findFirst({
      where: { workspace_id: workspace, id, expires_at: { gt: new Date() } },
      select: metadata,
    });
  }
  return {
    async create(
      workspace: string,
      id: string,
      fileName: string,
      spec: StatementSpec,
      bytes: Buffer,
    ) {
      const digest = createHash("sha256").update(bytes).digest();
      const found = await current(workspace);
      if (found) {
        if (found.id === id && digest.equals(found.digest)) {
          const saved = view(workspace, found);
          if (
            saved.spec.accountId === spec.accountId &&
            saved.spec.period === spec.period &&
            saved.spec.type === spec.type
          )
            return saved.summary;
        }
        throw new ApiError(
          409,
          "SAVED_PDF_EXISTS",
          "Resume or delete your existing PDF draft before starting another one.",
        );
      }
      const now = new Date();
      const state: SavedState = {
        fileName,
        spec,
        progress: { accountId: spec.accountId, edits: [] },
      };
      const record = await db.$transaction(async (tx) => {
        await tx.savedPdfDraft.deleteMany({
          where: { workspace_id: workspace, expires_at: { lte: now } },
        });
        const inserted = await tx.savedPdfDraft.createMany({
          data: {
            workspace_id: workspace,
            id,
            digest,
            file_bytes: seal(workspace, id, "file", bytes),
            review_bytes: seal(
              workspace,
              id,
              "review",
              Buffer.from(JSON.stringify(state)),
            ),
            saved_at: now,
            expires_at: expiry(now),
          },
          skipDuplicates: true,
        });
        if (!inserted.count) throw changed();
        return tx.savedPdfDraft.findUniqueOrThrow({
          where: { workspace_id: workspace },
          select: metadata,
        });
      });
      return summary(record, state);
    },
    async summary(workspace: string): Promise<SavedPdfSummary | null> {
      const row = await current(workspace);
      if (!row) return null;
      try {
        return view(workspace, row).summary;
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          error.code !== "SAVED_PDF_UNREADABLE"
        )
          throw error;
        return {
          ...summary(row, {
            fileName: "Saved PDF",
            progress: { accountId: "" },
          }),
          unreadable: true,
        };
      }
    },
    async load(workspace: string, id: string) {
      const row = await db.savedPdfDraft.findFirst({
        where: { workspace_id: workspace, id, expires_at: { gt: new Date() } },
        select: { ...metadata, file_bytes: true },
      });
      if (!row) throw unavailable();
      return {
        review: view(workspace, row),
        bytes: open(workspace, id, "file", row.file_bytes),
      };
    },
    async source(workspace: string, id: string) {
      const row = await db.savedPdfDraft.findFirst({
        where: { workspace_id: workspace, id, expires_at: { gt: new Date() } },
        select: { file_bytes: true },
      });
      if (!row) throw unavailable();
      return open(workspace, id, "file", row.file_bytes);
    },
    async save(
      workspace: string,
      id: string,
      version: number,
      requestId: string,
      progress: SavedPdfProgress,
    ) {
      const row = await current(workspace, id);
      if (!row) throw unavailable();
      const state = decode(workspace, row);
      const serialized = JSON.stringify(progress);
      const replay = (record: Metadata) =>
        record.version === version + 1 &&
        record.request_id === requestId &&
        JSON.stringify(decode(workspace, record).progress) === serialized;
      if (row.version !== version) {
        if (replay(row)) return summary(row, state);
        throw changed();
      }
      if (JSON.stringify(state.progress) === serialized)
        return summary(row, state);
      const now = new Date();
      const next = { ...state, progress };
      const [updated] = await db.savedPdfDraft.updateManyAndReturn({
        where: {
          workspace_id: workspace,
          id,
          version,
          expires_at: { gt: now },
        },
        data: {
          version: { increment: 1 },
          request_id: requestId,
          review_bytes: seal(
            workspace,
            id,
            "review",
            Buffer.from(JSON.stringify(next)),
          ),
          selected_count: progress.edits.filter(({ selected }) => selected)
            .length,
          saved_at: now,
          expires_at: expiry(now),
        },
        select: metadata,
      });
      if (updated) return summary(updated, next);
      const latest = await current(workspace, id);
      if (latest && replay(latest))
        return summary(latest, decode(workspace, latest));
      throw changed();
    },
    async remove(
      tx: Pick<PrismaClient, "savedPdfDraft">,
      workspace: string,
      id: string,
      version: number,
    ) {
      const result = await tx.savedPdfDraft.deleteMany({
        where: {
          workspace_id: workspace,
          id,
          version,
          expires_at: { gt: new Date() },
        },
      });
      if (!result.count) throw changed();
    },
  };
}
