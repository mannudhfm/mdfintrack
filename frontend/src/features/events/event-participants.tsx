import { lazy, Suspense, useState, type FormEvent } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { Link } from "react-router-dom";
import { useAppSelector, useFinancialCommand } from "@/app/store";
import { EmptyState, FinanceDialog } from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import { indexById } from "@/features/financial/calculations";
import {
  acceptsNewEventEntries,
  contributionFinancials,
  vendorFinancials,
} from "@/features/financial/event-calculations";
import {
  contributionSchema,
  rupeesToPaise,
  vendorSchema,
  type EventContribution,
  type EventRecord,
  type EventVendor,
} from "@/features/financial/model";
import type { TransactionFormRequest } from "@/features/transactions/transaction-form";
import { dayLabel, inr } from "@/utils/format";
import { formText } from "./event-utils";

const TransactionForm = lazy(
  () => import("@/features/transactions/transaction-form"),
);

function VendorForm({
  event,
  current,
  onClose,
}: {
  event: EventRecord;
  current?: EventVendor;
  onClose: () => void;
}) {
  const categories = useAppSelector((state) => state.financial.data.categories);
  const run = useFinancialCommand();
  const [error, setError] = useState("");
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const parsed = vendorSchema.safeParse({
      id: current?.id ?? nanoid(),
      eventId: event.id,
      name: formText(f, "name"),
      service: formText(f, "service"),
      categoryId: formText(f, "category"),
      notes: formText(f, "notes"),
      contact: formText(f, "contact"),
      due: formText(f, "due"),
      agreed: rupeesToPaise(formText(f, "agreed")),
      cancelled: f.has("cancelled"),
    });
    if (!parsed.success) {
      setError(
        "Enter a name, service, category, valid due date, and non-negative INR amount.",
      );
      return;
    }
    const issue = run({ kind: "save-vendor", vendor: parsed.data });
    if (issue) setError(issue);
    else onClose();
  }
  return (
    <FinanceDialog
      title={current ? "Edit vendor" : "Add vendor"}
      description="A commitment becomes an expense when a payment is recorded."
      onClose={onClose}
    >
      <form className="finance-form" onSubmit={save}>
        <div className="finance-fields">
          <label>
            Vendor name
            <input
              name="name"
              defaultValue={current?.name}
              maxLength={80}
              required
            />
          </label>
          <label>
            Service or purpose
            <input
              name="service"
              defaultValue={current?.service}
              maxLength={80}
              required
            />
          </label>
          <label>
            Expense category
            <select
              name="category"
              defaultValue={current?.categoryId ?? ""}
              required
            >
              <option value="">Choose a category</option>
              {categories
                .filter(
                  (c) =>
                    c.type === "expense" &&
                    (!c.archived || c.id === current?.categoryId),
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Agreed amount in INR
            <input
              name="agreed"
              inputMode="decimal"
              defaultValue={current ? String(current.agreed / 100) : ""}
              required
            />
          </label>
          <label>
            Payment due date
            <input
              name="due"
              type="date"
              defaultValue={current?.due ?? event.end}
              required
            />
          </label>
          <label>
            Demo contact
            <input
              name="contact"
              defaultValue={current?.contact}
              maxLength={120}
            />
          </label>
        </div>
        <label>
          Notes
          <textarea
            name="notes"
            defaultValue={current?.notes}
            maxLength={500}
            rows={2}
          />
        </label>
        {current && (
          <label className="phase3-check">
            <input
              name="cancelled"
              type="checkbox"
              defaultChecked={current.cancelled}
            />{" "}
            Cancel remaining commitment
          </label>
        )}
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save vendor
          </Button>
        </div>
      </form>
    </FinanceDialog>
  );
}

function ContributionForm({
  event,
  current,
  onClose,
}: {
  event: EventRecord;
  current?: EventContribution;
  onClose: () => void;
}) {
  const run = useFinancialCommand();
  const [error, setError] = useState("");
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const parsed = contributionSchema.safeParse({
      id: current?.id ?? nanoid(),
      eventId: event.id,
      name: formText(f, "name"),
      promised: rupeesToPaise(formText(f, "promised")),
      notes: formText(f, "notes"),
      cancelled: f.has("cancelled"),
    });
    if (!parsed.success) {
      setError("Enter a contributor and a positive INR promise.");
      return;
    }
    const issue = run({ kind: "save-contribution", contribution: parsed.data });
    if (issue) setError(issue);
    else onClose();
  }
  return (
    <FinanceDialog
      title={current ? "Edit contribution" : "Add contribution"}
      description="Track non-repayable promises. Record a separate receipt once funds arrive."
      onClose={onClose}
    >
      <form className="finance-form" onSubmit={save}>
        <div className="finance-fields">
          <label>
            Contributor
            <input
              name="name"
              defaultValue={current?.name}
              maxLength={80}
              required
            />
          </label>
          <label>
            Promised amount in INR
            <input
              name="promised"
              inputMode="decimal"
              defaultValue={current ? String(current.promised / 100) : ""}
              required
            />
          </label>
        </div>
        <label>
          Notes
          <textarea
            name="notes"
            maxLength={500}
            defaultValue={current?.notes}
            rows={2}
          />
        </label>
        {current && (
          <label className="phase3-check">
            <input
              name="cancelled"
              type="checkbox"
              defaultChecked={current.cancelled}
            />{" "}
            Cancel remaining promise
          </label>
        )}
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save contribution
          </Button>
        </div>
      </form>
    </FinanceDialog>
  );
}

export function VendorsTab({ event }: { event: EventRecord }) {
  const data = useAppSelector((state) => state.financial.data);
  const [form, setForm] = useState<EventVendor | "new">();
  const [transaction, setTransaction] = useState<TransactionFormRequest>();
  const vendors = data.vendors.filter(({ eventId }) => eventId === event.id);
  const index = indexById(data.transactions);
  const eligible = acceptsNewEventEntries(event);
  return (
    <div className="finance-page">
      <section className="panel event-section">
        <div className="panel-header">
          <div>
            <h2>Vendor commitments</h2>
            <p>Pending amounts are outside actual spending until paid.</p>
          </div>
          {eligible && (
            <Button variant="primary" onClick={() => setForm("new")}>
              Add vendor
            </Button>
          )}
        </div>
        {vendors.length ? (
          <div className="finance-card-grid">
            {vendors.map((vendor) => {
              const result = vendorFinancials(vendor, data.transactions, index);
              return (
                <article className="panel finance-record" key={vendor.id}>
                  <div className="finance-inline">
                    <h2 className="finance-grow">{vendor.name}</h2>
                    <span className="finance-tag">{result.status}</span>
                  </div>
                  <p>
                    {vendor.service} · Due {dayLabel(vendor.due)}
                  </p>
                  <dl className="finance-facts">
                    <div>
                      <dt>Agreed</dt>
                      <dd>{inr(vendor.agreed)}</dd>
                    </div>
                    <div>
                      <dt>Net paid</dt>
                      <dd>{inr(result.paid)}</dd>
                    </div>
                    <div>
                      <dt>Pending</dt>
                      <dd>{inr(result.pending)}</dd>
                    </div>
                    <div>
                      <dt>Refunded</dt>
                      <dd>{inr(result.refunds)}</dd>
                    </div>
                  </dl>
                  {vendor.contact && <p>Contact: {vendor.contact}</p>}
                  {vendor.notes && <p>{vendor.notes}</p>}
                  <div className="finance-actions">
                    <Button onClick={() => setForm(vendor)}>Edit vendor</Button>
                    {eligible && !vendor.cancelled && (
                      <Button
                        variant="primary"
                        onClick={() =>
                          setTransaction({
                            mode: "new",
                            type: "expense",
                            eventId: event.id,
                            vendorId: vendor.id,
                            categoryId: vendor.categoryId,
                            merchant: vendor.name,
                            amountInPaise: result.pending,
                          })
                        }
                      >
                        Record payment
                      </Button>
                    )}
                    <Button variant="ghost" asChild>
                      <Link
                        to={
                          "/transactions?vendor=" +
                          encodeURIComponent(vendor.id)
                        }
                      >
                        Linked transactions ({result.linked.length})
                      </Link>
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="No vendors yet"
            description="Add a commitment to track its due date, advances, and refunds."
          />
        )}
      </section>
      {form && (
        <VendorForm
          event={event}
          current={form === "new" ? undefined : form}
          onClose={() => setForm(undefined)}
        />
      )}
      {transaction && (
        <Suspense fallback={<p role="status">Loading transaction form…</p>}>
          <TransactionForm
            request={transaction}
            onClose={() => setTransaction(undefined)}
          />
        </Suspense>
      )}
    </div>
  );
}

export function ContributionsTab({ event }: { event: EventRecord }) {
  const data = useAppSelector((state) => state.financial.data);
  const [form, setForm] = useState<EventContribution | "new">();
  const [transaction, setTransaction] = useState<TransactionFormRequest>();
  const promises = data.contributions.filter(
    ({ eventId }) => eventId === event.id,
  );
  const accounts = indexById(data.accounts);
  const eligible = acceptsNewEventEntries(event);
  return (
    <div className="finance-page">
      <section className="panel event-section">
        <div className="panel-header">
          <div>
            <h2>Family contributions</h2>
            <p>
              Promises track funding plans. Received amounts come from linked
              income transactions.
            </p>
          </div>
          {eligible && (
            <Button variant="primary" onClick={() => setForm("new")}>
              Add contribution
            </Button>
          )}
        </div>
        {promises.length ? (
          <div className="finance-card-grid">
            {promises.map((promise) => {
              const result = contributionFinancials(promise, data.transactions);
              const last = [...result.linked].sort((a, b) =>
                b.date.localeCompare(a.date),
              )[0];
              return (
                <article className="panel finance-record" key={promise.id}>
                  <div className="finance-inline">
                    <h2 className="finance-grow">{promise.name}</h2>
                    <span className="finance-tag">{result.status}</span>
                  </div>
                  <dl className="finance-facts">
                    <div>
                      <dt>Promised</dt>
                      <dd>{inr(promise.promised)}</dd>
                    </div>
                    <div>
                      <dt>Received</dt>
                      <dd>{inr(result.received)}</dd>
                    </div>
                    <div>
                      <dt>Pending</dt>
                      <dd>{inr(result.pending)}</dd>
                    </div>
                    <div>
                      <dt>Latest receipt</dt>
                      <dd>
                        {last
                          ? dayLabel(last.date) +
                            " · " +
                            (accounts.get(last.accountId)?.name ?? "")
                          : "—"}
                      </dd>
                    </div>
                  </dl>
                  {promise.notes && <p>{promise.notes}</p>}
                  <div className="finance-actions">
                    <Button onClick={() => setForm(promise)}>
                      Edit contribution
                    </Button>
                    {eligible && !promise.cancelled && (
                      <Button
                        variant="primary"
                        onClick={() =>
                          setTransaction({
                            mode: "new",
                            type: "income",
                            eventId: event.id,
                            contributionId: promise.id,
                            merchant: promise.name,
                            amountInPaise: result.pending,
                          })
                        }
                      >
                        Record receipt
                      </Button>
                    )}
                    <Button variant="ghost" asChild>
                      <Link
                        to={
                          "/transactions?contribution=" +
                          encodeURIComponent(promise.id)
                        }
                      >
                        Linked receipts ({result.linked.length})
                      </Link>
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="No contributions yet"
            description="Add a non-repayable promise to track outstanding and received funds."
          />
        )}
      </section>
      {form && (
        <ContributionForm
          event={event}
          current={form === "new" ? undefined : form}
          onClose={() => setForm(undefined)}
        />
      )}
      {transaction && (
        <Suspense fallback={<p role="status">Loading transaction form…</p>}>
          <TransactionForm
            request={transaction}
            onClose={() => setTransaction(undefined)}
          />
        </Suspense>
      )}
    </div>
  );
}
