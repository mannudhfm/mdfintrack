import { randomUUID } from "node:crypto";
import { ApiError } from "../http/errors.js";
import type {
  StatementSpec,
  Extraction,
} from "../../../frontend/src/features/statement-import/statement-fixtures.js";
import type {
  ExtractionSummary,
  PdfLayout,
  StatementFormat,
} from "../../../frontend/src/features/statement-import/upload-contract.js";
import type { Table } from "./table.js";

export const STATEMENT_DRAFT_TTL_MS = 60 * 60_000;

type Owner = { sessionId: string; workspaceId: string };
type Review = {
  id: string;
  revision: number;
  spec: StatementSpec;
  acknowledgedMismatch: string;
  extraction: Extract<Extraction, { state: "completed" }>;
  summary: ExtractionSummary;
};
type Draft = Owner & {
  id: string;
  spec: StatementSpec;
  format: StatementFormat;
  digest: string;
  tables: Table[];
  pdf?: PdfLayout;
  savedPdfId?: string;
  review?: Review;
  timer: NodeJS.Timeout;
  expiresAt: number;
};

const unavailable = () =>
  new ApiError(
    404,
    "STATEMENT_DRAFT_UNAVAILABLE",
    "The server no longer has this statement draft.",
  );

export function statementDrafts() {
  const entries = new Map<string, Draft>();
  const belongs = (draft: Draft, owner: Owner) =>
    draft.sessionId === owner.sessionId &&
    draft.workspaceId === owner.workspaceId;
  function remove(id: string) {
    const draft = entries.get(id);
    if (draft) clearTimeout(draft.timer);
    entries.delete(id);
  }
  function get(id: string, owner: Owner) {
    const draft = entries.get(id);
    if (!draft || !belongs(draft, owner)) throw unavailable();
    if (draft.expiresAt <= Date.now()) {
      remove(id);
      throw new ApiError(
        410,
        "STATEMENT_EXPIRED",
        "The statement draft expired on the server.",
      );
    }
    return draft;
  }
  return {
    add(input: Omit<Draft, "id" | "timer" | "expiresAt" | "review">) {
      for (const draft of entries.values()) {
        if (belongs(draft, input)) remove(draft.id);
      }
      if (entries.size >= 8)
        throw new ApiError(
          429,
          "STATEMENT_BUSY",
          "Statement extraction is busy. Try again shortly.",
        );
      const id = randomUUID();
      const ttl = STATEMENT_DRAFT_TTL_MS;
      entries.set(id, {
        ...input,
        id,
        expiresAt: Date.now() + ttl,
        timer: setTimeout(() => remove(id), ttl).unref(),
      });
      return id;
    },
    get,
    discard(id: string, owner: Owner) {
      get(id, owner);
      remove(id);
    },
    reviewed(id: string, owner: Owner) {
      const entry = [...entries.values()].find(
        (draft) => draft.review?.id === id && belongs(draft, owner),
      );
      if (!entry) throw unavailable();
      const draft = get(entry.id, owner);
      return { draft, review: draft.review! };
    },
  };
}
