import { addDays, parseISO } from "date-fns";
import { applyFinancialCommand } from "@/features/financial/state";
import { dateOnly } from "@/features/financial/calculations";
import {
  occurrenceKey,
  loanLinkFor,
} from "@/features/financial/planning-integrity";
import { scheduleDates } from "@/features/financial/planning-calculations";
import type {
  Dataset,
  RecurringItem,
  RecurringOccurrence,
  Transaction,
} from "@/features/financial/model";
import { upsert } from "./helpers";

export function saveRecurring(
  data: Dataset,
  item: RecurringItem,
  today: string,
) {
  const existing = data.planning.recurring.find(({ id }) => id === item.id);
  const changed =
    existing &&
    (
      ["frequency", "interval", "anchor", "end", "start", "status"] as const
    ).some((field) => existing[field] !== item[field]);
  let occurrences = data.planning.occurrences;
  let saved =
    existing && !changed ? { ...item, firstDue: existing.firstDue } : item;
  if (existing && changed) {
    const cutoff = dateOnly(addDays(parseISO(today), -1));
    if (existing.status === "Active") {
      const seen = new Set(occurrences.map(({ id }) => id));
      const past = scheduleDates(existing, {
        from: existing.firstDue,
        to: cutoff,
      });
      occurrences = [
        ...occurrences,
        ...past.flatMap((date) => {
          const id = occurrenceKey(existing.id, date);
          return seen.has(id)
            ? []
            : [
                {
                  id,
                  scheduled: date,
                  due: date,
                  itemId: item.id,
                  skipped: false,
                },
              ];
        }),
      ];
    }
    saved = { ...item, firstDue: item.anchor < today ? today : item.anchor };
    if (item.status !== "Active" && item.end && item.end < saved.firstDue)
      saved.firstDue = item.anchor;
  }
  return {
    data: {
      ...data,
      planning: {
        ...data.planning,
        recurring: upsert(data.planning.recurring, saved),
        occurrences,
      },
    },
    message: "Recurring item saved.",
  };
}

export type OccurrenceAction =
  | { type: "record"; transaction: Transaction }
  | { type: "link"; transactionId: string }
  | { type: "reschedule"; due: string }
  | { type: "skip" | "reopen" | "unlink" };

export function updateOccurrence(
  data: Dataset,
  initial: RecurringOccurrence,
  action: OccurrenceAction,
): { data: Dataset; message: string } | string {
  const item = data.planning.recurring.find(({ id }) => id === initial.itemId);
  const existing = data.planning.occurrences.find(
    ({ id }) => id === initial.id,
  );
  const occurrence = existing ?? initial;
  if (
    !item ||
    (!existing &&
      (item.status !== "Active" ||
        !scheduleDates(item, { from: initial.scheduled, to: initial.scheduled })
          .length ||
        initial.id !== occurrenceKey(item.id, initial.scheduled)))
  )
    return "This occurrence is no longer scheduled.";
  if (occurrence.transactionId && action.type !== "unlink")
    return "This occurrence already has a recorded payment.";
  if (occurrence.skipped && action.type !== "reopen")
    return "Reopen the skipped occurrence first.";
  let next = data;
  let changed = occurrence;
  if (action.type === "record" || action.type === "link") {
    const tx =
      action.type === "record"
        ? action.transaction
        : data.transactions.find(({ id }) => id === action.transactionId);
    if (
      tx?.type !== "expense" ||
      tx.eventId ||
      tx.categoryId !== item.categoryId ||
      (item.subcategoryId && tx.subcategoryId !== item.subcategoryId) ||
      loanLinkFor(data, tx) ||
      data.planning.occurrences.some(
        ({ transactionId }) => transactionId === tx.id,
      )
    )
      return "Choose an unused regular expense matching this item’s category.";
    if (action.type === "record") {
      if (data.transactions.some(({ id }) => id === tx.id))
        return "This payment is already in the ledger.";
      const saved = applyFinancialCommand(data, {
        kind: "save-transaction",
        row: tx,
      });
      if (typeof saved === "string") return saved;
      next = saved.data;
    }
    changed = { ...occurrence, transactionId: tx.id };
  } else if (action.type === "reschedule") {
    changed = { ...occurrence, due: action.due };
  } else if (action.type === "unlink") {
    changed = { ...occurrence, transactionId: undefined };
  } else {
    changed = { ...occurrence, skipped: action.type === "skip" };
  }
  return {
    data: {
      ...next,
      planning: {
        ...next.planning,
        occurrences: upsert(next.planning.occurrences, changed),
      },
    },
    message: "Recurring occurrence updated.",
  };
}
