import { describe, expect, it } from "vitest";
import { apiError, isUncertain } from "@/app/api";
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

it("recognizes a proxy's non-JSON 401 as sign-in required", () => {
  const error = { status: "PARSING_ERROR", originalStatus: 401 };
  expect(apiError(error)).toMatchObject({ status: 401, code: "AUTH_REQUIRED" });
  expect(isUncertain(error)).toBe(false);
});

it("distinguishes a gateway timeout and a rejected password from session expiry", () => {
  const timeout = { status: "PARSING_ERROR", originalStatus: 504 };
  const password = {
    status: 401,
    data: {
      error: { code: "INVALID_CREDENTIALS", message: "Check your password." },
    },
  };
  expect(apiError(timeout).code).toBeUndefined();
  expect(isUncertain(timeout)).toBe(true);
  expect(apiError(password).code).toBe("INVALID_CREDENTIALS");
});
