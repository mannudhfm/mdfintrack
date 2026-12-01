import { expect, it } from "vitest";
import {
  MAX_PAISE,
  MAX_SAFE_PAISE,
  paiseNumber,
} from "../../src/domain/money.js";

it("converts record paise and exact bounded aggregate strings", () => {
  expect(paiseNumber(MAX_PAISE)).toBe(999_999_999_999);
  expect(paiseNumber("-999999999999")).toBe(-999_999_999_999);
  expect(paiseNumber("1999999999998", MAX_SAFE_PAISE)).toBe(1_999_999_999_998);
});

it("rejects oversized record and aggregate values before JavaScript number conversion", () => {
  expect(() => paiseNumber(MAX_PAISE + 1n)).toThrow(RangeError);
  expect(() => paiseNumber("1000000000000")).toThrow(RangeError);
  expect(() => paiseNumber("9007199254740993", MAX_SAFE_PAISE)).toThrow(
    RangeError,
  );
  expect(() => paiseNumber(1n, MAX_SAFE_PAISE + 1n)).toThrow(RangeError);
  expect(() => paiseNumber("125.25")).toThrow(RangeError);
});
