import { randomUUID } from "node:crypto";
import { createApiFixture, origin } from "./api.js";
export type Member = Awaited<
  ReturnType<ReturnType<typeof createApiFixture>["register"]>
>;
export const api = "/api/v1";
export function write(
  member: Member,
  method: "post" | "patch" | "delete",
  path: string,
  body: object = {},
  revision = 0,
  key = randomUUID(),
) {
  return member.agent[method](api + path)
    .set("Origin", origin)
    .set("X-CSRF-Token", member.csrf)
    .set("If-Match", String(revision))
    .set("Idempotency-Key", key)
    .send(body);
}
export const asset = (id: string, openingBalance = 0) => ({
  id,
  name: id,
  type: "bank",
  institution: "Fixture Bank",
  openingBalance,
  openingDate: "2026-11-01",
  lastFour: "",
  color: "#a48bfc",
  icon: "bank",
  notes: "",
  archived: false,
});
export const expense = (
  id: string,
  amountInPaise: number,
  accountId = "cash",
) => ({
  id,
  type: "expense",
  accountId,
  amountInPaise,
  date: "2026-11-09",
  merchant: "Groceries",
  categoryId: "category-food-groceries",
});
