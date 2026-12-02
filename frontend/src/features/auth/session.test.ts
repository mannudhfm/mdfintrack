import { describe, expect, it } from "vitest";
import { validatedDestination } from "./session";

describe("post-login navigation", () => {
  it("preserves an internal financial route and its filters", () => {
    expect(validatedDestination("/transactions?account=salary#ledger")).toBe(
      "/transactions?account=salary#ledger",
    );
    expect(validatedDestination("/events/family-celebration")).toBe(
      "/events/family-celebration",
    );
  });

  it.each([
    "//example.test",
    "https://example.test",
    "/\\example.test",
    "/demo/transactions",
    "/register",
    "/unknown",
  ])("uses the dashboard for an unsafe destination %s", (destination) => {
    expect(validatedDestination(destination)).toBe("/");
  });
});
