import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StatementSessionWarning } from "./statement-session-warning";

const { useSessionsQuery } = vi.hoisted(() => ({
  useSessionsQuery: vi.fn(),
}));
vi.mock("@/app/api", () => ({
  workspaceApi: { useSessionsQuery },
}));

const started = Date.parse("2026-12-19T10:00:00Z");
const minute = 60_000;

function setSession(absoluteMinutes: number) {
  useSessionsQuery.mockReturnValue({
    currentData: {
      sessions: [
        {
          current: true,
          expires_at: new Date(
            started + absoluteMinutes * minute,
          ).toISOString(),
        },
      ],
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(started);
});
afterEach(() => vi.useRealTimers());

it("warns before the fixed deadline and asks for sign-in after it passes", () => {
  setSession(6);
  render(<StatementSessionWarning />);
  expect(screen.queryByRole("status")).toBeNull();
  act(() => vi.advanceTimersByTime(minute));
  expect(screen.getByRole("status")).toHaveTextContent("5 minutes");
  expect(screen.queryByRole("button")).toBeNull();
  act(() => vi.advanceTimersByTime(5 * minute));
  expect(screen.getByRole("status")).toHaveTextContent("Sign in again");
});
