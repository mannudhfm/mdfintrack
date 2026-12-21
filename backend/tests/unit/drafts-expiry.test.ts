import { expect, it, vi } from "vitest";
import { statementDrafts } from "../../src/statements/drafts.js";

it("rejects expired reviews even if the cleanup timer has not run yet", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const drafts = statementDrafts();
  const owner = { workspaceId: "workspace", sessionId: "session" };
  try {
    const id = drafts.add({
      ...owner,
      spec: {
        accountId: "bank",
        institution: "Fictional",
        period: "2026-11",
        type: "bank",
        fixture: "everyday",
      },
      format: "csv",
      digest: "fictional",
      tables: [],
    });
    expect(() => drafts.get(id, { ...owner, sessionId: "another" })).toThrow(
      expect.objectContaining({
        status: 404,
        code: "STATEMENT_DRAFT_UNAVAILABLE",
      }),
    );
    const deadline = Date.now() + 60 * 60_000;
    vi.setSystemTime(deadline - 1);
    expect(drafts.get(id, owner).digest).toBe("fictional");
    vi.setSystemTime(deadline);
    expect(() => drafts.get(id, owner)).toThrow(
      expect.objectContaining({ status: 410, code: "STATEMENT_EXPIRED" }),
    );
    expect(() => drafts.get(id, owner)).toThrow(
      expect.objectContaining({
        status: 404,
        code: "STATEMENT_DRAFT_UNAVAILABLE",
      }),
    );
  } finally {
    vi.useRealTimers();
  }
});
