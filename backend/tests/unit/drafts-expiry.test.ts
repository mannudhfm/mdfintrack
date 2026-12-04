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
      "unavailable",
    );
    vi.setSystemTime(Date.now() + 15 * 60_000);
    expect(() => drafts.get(id, owner)).toThrow("expired");
    expect(() => drafts.get(id, owner)).toThrow("unavailable");
  } finally {
    vi.useRealTimers();
  }
});
