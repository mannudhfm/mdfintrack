import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StatementSessionWarning } from "./statement-session-warning";

const { useSessionsQuery, refetch } = vi.hoisted(() => ({
  useSessionsQuery: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock("@/app/api", () => ({
  apiError: () => ({ message: "Could not check your session." }),
  workspaceApi: { useSessionsQuery },
}));

const started = Date.parse("2026-12-19T10:00:00Z");
const minute = 60_000;

function setSession(idleMinutes: number, absoluteMinutes = 60) {
  useSessionsQuery.mockReturnValue({
    currentData: {
      sessions: [
        {
          current: true,
          idle_expires_at: new Date(
            started + idleMinutes * minute,
          ).toISOString(),
          expires_at: new Date(
            started + absoluteMinutes * minute,
          ).toISOString(),
        },
      ],
    },
    isFetching: false,
    refetch,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(started);
  refetch.mockReset();
});
afterEach(() => vi.useRealTimers());

it("warns before expiration and refreshes only when asked", () => {
  setSession(30);
  const { rerender } = render(<StatementSessionWarning />);
  expect(screen.queryByRole("status")).toBeNull();
  act(() => vi.advanceTimersByTime(25 * minute));
  expect(screen.getByRole("status")).toHaveTextContent("5 minutes");
  expect(refetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep session active" }));
  expect(refetch).toHaveBeenCalledOnce();
  setSession(55);
  rerender(<StatementSessionWarning />);
  expect(screen.queryByRole("status")).toBeNull();
});

it("shows the deadline warning without extending an absolute or elapsed limit", () => {
  setSession(4, 4);
  render(<StatementSessionWarning />);
  expect(screen.getByRole("status")).toHaveTextContent("4 minutes");
  expect(screen.queryByRole("button")).toBeNull();
  act(() => vi.advanceTimersByTime(4 * minute));
  expect(screen.getByRole("status")).toHaveTextContent("deadline has passed");
  expect(refetch).not.toHaveBeenCalled();
});
