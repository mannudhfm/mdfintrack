import { expect, it } from "vitest";
import { createDemoDataset } from "@/features/financial/seed";
import { listOccurrences } from "@/features/financial/planning-calculations";
import { updateOccurrence } from "./recurring-commands";

it("links an existing regular expense once, with no extra ledger entry", () => {
  const data = createDemoDataset();
  const when = { from: "2026-12-01", to: "2026-12-31" };
  const { occurrence, item } = listOccurrences(data, when, when.from)[0];
  const expense = data.transactions.find(
    (row) =>
      row.type === "expense" &&
      row.categoryId === item.categoryId &&
      !row.eventId,
  )!;
  const linked = updateOccurrence(data, occurrence, {
    type: "link",
    transactionId: expense.id,
  });
  if (typeof linked === "string") throw Error(linked);
  expect(linked.data.transactions).toEqual(data.transactions);
  expect(listOccurrences(linked.data, when, when.from)[0].status).toBe("Paid");
  expect(
    typeof updateOccurrence(linked.data, occurrence, {
      type: "link",
      transactionId: expense.id,
    }),
  ).toBe("string");
  const unlinked = updateOccurrence(linked.data, occurrence, {
    type: "unlink",
  });
  if (typeof unlinked === "string") throw Error(unlinked);
  expect(unlinked.data.transactions).toEqual(data.transactions);
  expect(listOccurrences(unlinked.data, when, when.from)[0].status).toBe("Due");
});
