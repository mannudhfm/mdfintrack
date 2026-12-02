import { nanoid } from "@reduxjs/toolkit";
import { useState, type FormEvent } from "react";
import { useAppSelector, useFinancialCommand } from "@/app/store";
import { FinanceDialog } from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import { dateOnly } from "@/features/financial/calculations";
import {
  allocationSchema,
  eventSchema,
  eventStatuses,
  eventTypes,
  iconNames,
  palette,
  rupeesToPaise,
  type EventAllocation,
  type EventRecord,
} from "@/features/financial/model";

import { formText } from "./event-utils";

export function EventForm({
  current,
  onClose,
  onSaved,
}: {
  current?: EventRecord;
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const run = useFinancialCommand(true);
  const [id] = useState(() => current?.id ?? nanoid());
  const [warning, setWarning] = useState<EventRecord>();
  const [error, setError] = useState("");
  async function commit(event: EventRecord, allowOverrun = false) {
    const saving = run(
      { kind: "save-event", event, allowOverrun },
      Boolean(current),
    );
    const issue = saving instanceof Promise ? await saving : saving;
    if (issue?.includes("Confirm the budget")) {
      setWarning(event);
      setError("");
    } else if (issue) setError(issue);
    else {
      onClose();
      onSaved?.(event.id);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const amount = formText(fields, "budget");
    const budget = amount ? rupeesToPaise(amount) : null;
    const parsed = eventSchema.safeParse({
      id,
      archived: current?.archived ?? false,
      name: formText(fields, "name"),
      type: formText(fields, "type"),
      status: formText(fields, "status"),
      description: formText(fields, "description"),
      start: formText(fields, "start"),
      end: formText(fields, "end"),
      budget,
      notes: formText(fields, "notes"),
      location: formText(fields, "location"),
      icon: formText(fields, "icon"),
      color: formText(fields, "color"),
    });
    if ((amount && budget === null) || !parsed.success) {
      setError(
        "Enter an event name, a non-negative INR budget or blank, and an end date on or after the start.",
      );
      return;
    }
    commit(parsed.data);
  }
  const today = dateOnly(new Date());
  return (
    <FinanceDialog
      title={current ? "Edit event" : "Create event"}
      description="Set up a shared workspace for the event’s expenses and funding."
      onClose={onClose}
    >
      <form className="finance-form" onSubmit={save} hidden={Boolean(warning)}>
        <div className="finance-fields">
          <label>
            Event name
            <input
              name="name"
              maxLength={80}
              defaultValue={current?.name}
              required
            />
          </label>
          <label>
            Event type
            <select
              name="type"
              defaultValue={current?.type ?? "Family function"}
            >
              {eventTypes.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
          </label>
          <label>
            Start date
            <input
              name="start"
              type="date"
              defaultValue={current?.start ?? today}
              required
            />
          </label>
          <label>
            End date
            <input
              name="end"
              type="date"
              defaultValue={current?.end ?? today}
              required
            />
          </label>
          <label>
            Planned budget in INR
            <input
              name="budget"
              inputMode="decimal"
              placeholder="Optional"
              defaultValue={
                current?.budget == null ? "" : String(current.budget / 100)
              }
            />
          </label>
          <label>
            Status
            <select name="status" defaultValue={current?.status ?? "Planned"}>
              {eventStatuses.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
          <label>
            Icon
            <select name="icon" defaultValue={current?.icon ?? "heart"}>
              {iconNames.map((icon) => (
                <option key={icon}>{icon}</option>
              ))}
            </select>
          </label>
          <label>
            Color
            <input
              name="color"
              type="color"
              defaultValue={current?.color ?? palette[0]}
            />
          </label>
        </div>
        <label>
          Location
          <input
            name="location"
            defaultValue={current?.location}
            maxLength={120}
          />
        </label>
        <label>
          Description
          <textarea
            name="description"
            rows={2}
            maxLength={500}
            defaultValue={current?.description}
          />
        </label>
        <label>
          Notes
          <textarea
            name="notes"
            rows={2}
            maxLength={500}
            defaultValue={current?.notes}
          />
        </label>
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save event
          </Button>
        </div>
      </form>
      {warning && (
        <div className="finance-form">
          <p role="alert" className="warning">
            This budget is below current spending or planned category
            allocations.
          </p>
          <div className="dialog-actions">
            <Button onClick={() => setWarning(undefined)}>Keep editing</Button>
            <Button variant="primary" onClick={() => commit(warning, true)}>
              Confirm budget
            </Button>
          </div>
        </div>
      )}
    </FinanceDialog>
  );
}

export function AllocationForm({
  event,
  current,
  onClose,
}: {
  event: EventRecord;
  current?: EventAllocation;
  onClose: () => void;
}) {
  const categories = useAppSelector((state) => state.financial.data.categories);
  const run = useFinancialCommand(true);
  const [categoryId, setCategory] = useState(current?.categoryId ?? "");
  const [subcategoryId, setSubcategory] = useState(
    current?.subcategoryId ?? "",
  );
  const [warning, setWarning] = useState<EventAllocation>();
  const [error, setError] = useState("");
  async function commit(allocation: EventAllocation, allowOverrun = false) {
    const saving = run({
      kind: "save-allocation",
      allocation,
      allowOverrun,
    });
    const issue = saving instanceof Promise ? await saving : saving;
    if (issue?.includes("Confirm the budget")) {
      setWarning(allocation);
      setError("");
    } else if (issue) setError(issue);
    else onClose();
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const label =
      formText(f, "label") ||
      categories.find(({ id }) => id === categoryId)?.name;
    const parsed = allocationSchema.safeParse({
      id: current?.id ?? nanoid(),
      eventId: event.id,
      label,
      categoryId: categoryId || undefined,
      subcategoryId: subcategoryId || undefined,
      amount: rupeesToPaise(formText(f, "amount")),
      archived: false,
    });
    if (!parsed.success)
      setError(
        "Enter an allocation label or category and a non-negative INR amount.",
      );
    else commit(parsed.data);
  }
  return (
    <FinanceDialog
      title={current ? "Edit allocation" : "Add allocation"}
      description="A custom allocation can be selected on individual event expenses."
      onClose={onClose}
    >
      <form className="finance-form" onSubmit={save} hidden={Boolean(warning)}>
        <label>
          Allocation label
          <input name="label" maxLength={80} defaultValue={current?.label} />
        </label>
        <label>
          Expense category
          <select
            value={categoryId}
            onChange={(e) => {
              setCategory(e.target.value);
              setSubcategory("");
            }}
          >
            <option value="">Custom event allocation</option>
            {categories
              .filter(
                (c) =>
                  c.type === "expense" &&
                  (!c.archived || c.id === current?.categoryId),
              )
              .map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
        {categoryId && (
          <label>
            Subcategory
            <select
              value={subcategoryId}
              onChange={(e) => setSubcategory(e.target.value)}
            >
              <option value="">All subcategories</option>
              {categories
                .find(({ id }) => id === categoryId)
                ?.subcategories.filter(
                  (sub) => !sub.archived || sub.id === current?.subcategoryId,
                )
                .map((sub) => (
                  <option value={sub.id} key={sub.id}>
                    {sub.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label>
          Planned amount in INR
          <input
            name="amount"
            inputMode="decimal"
            defaultValue={current ? String(current.amount / 100) : ""}
            required
          />
        </label>
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save allocation
          </Button>
        </div>
      </form>
      {warning && (
        <div className="finance-form">
          <p role="alert" className="warning">
            Total planned allocations exceed the event budget.
          </p>
          <div className="dialog-actions">
            <Button onClick={() => setWarning(undefined)}>Keep editing</Button>
            <Button variant="primary" onClick={() => commit(warning, true)}>
              Confirm allocation
            </Button>
          </div>
        </div>
      )}
    </FinanceDialog>
  );
}
