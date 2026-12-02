import { useState } from "react";
import { Plus } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAppSelector, useFinancialCommand } from "@/app/store";
import {
  ConfirmAction,
  EmptyState,
  FinanceIcon,
  PageHeader,
  SummaryCards,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import { eventFinancials } from "@/features/financial/event-calculations";
import {
  eventStatuses,
  eventTypes,
  type EventRecord,
} from "@/features/financial/model";
import { dayLabel, inr } from "@/utils/format";
import { EventForm } from "./event-forms";

import { budgetAmount, utilization } from "./event-utils";

export function EventsPage() {
  const data = useAppSelector((state) => state.financial.data);
  const run = useFinancialCommand();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<EventRecord | "new">();
  const [archive, setArchive] = useState<EventRecord>();
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState("recent");
  const invalidDates = Boolean(from && to && from > to);
  const visible = data.events
    .filter(
      (event) =>
        !invalidDates &&
        (!type || event.type === type) &&
        (!status ||
          (status === "Archived"
            ? event.archived
            : !event.archived && event.status === status)) &&
        (!from || event.end >= from) &&
        (!to || event.start <= to) &&
        [event.name, event.description, event.location].some((text) =>
          text.toLowerCase().includes(search.trim().toLowerCase()),
        ),
    )
    .map((event) => ({ event, finance: eventFinancials(data, event.id) }))
    .sort((a, b) =>
      sort === "name"
        ? a.event.name.localeCompare(b.event.name)
        : sort === "spending"
          ? b.finance.netSpent - a.finance.netSpent
          : b.event.start.localeCompare(a.event.start),
    );
  const form = editing ?? (params.get("create") === "1" ? "new" : undefined);
  function close() {
    setEditing(undefined);
    if (params.has("create")) setParams({}, { replace: true });
  }
  return (
    <div className="finance-page">
      <PageHeader
        title="Events & Functions"
        description="Plan a function, track what you’ve spent, and see what’s still owed."
      >
        <Button variant="primary" onClick={() => setEditing("new")}>
          <Plus size={17} /> Create event
        </Button>
      </PageHeader>
      <p className="empty-text">
        Totals for the events matching these filters · lifetime figures
      </p>
      <SummaryCards
        items={[
          { label: "Total events", value: visible.length },
          {
            label: "Active events",
            value: visible.filter(
              ({ event }) => !event.archived && event.status === "In progress",
            ).length,
          },
          {
            label: "Planned budgets",
            value: inr(
              visible.reduce((sum, { event }) => sum + (event.budget ?? 0), 0),
            ),
          },
          {
            label: "Actual net spending",
            value: inr(
              visible.reduce((sum, { finance }) => sum + finance.netSpent, 0),
            ),
          },
          {
            label: "Pending vendor commitments",
            value: inr(
              visible.reduce((sum, { finance }) => sum + finance.pending, 0),
            ),
          },
        ]}
      />
      <section
        className="panel finance-filter-fields"
        aria-label="Event filters"
      >
        <label>
          Search events
          <input
            type="search"
            placeholder="Name, description, or location"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Event type
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            {eventTypes.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {[...eventStatuses, "Archived"].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <label>
          Sort events
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="recent">Latest start</option>
            <option value="name">Name</option>
            <option value="spending">Highest spending</option>
          </select>
        </label>
      </section>
      {invalidDates && (
        <p className="negative" role="alert">
          Choose a start date on or before the end date.
        </p>
      )}
      {visible.length ? (
        <div className="finance-card-grid">
          {visible.map(({ event, finance }) => (
            <article key={event.id} className="panel finance-record">
              <div className="finance-inline">
                <FinanceIcon icon={event.icon} color={event.color} />
                <div className="finance-grow">
                  <h2>
                    <Link to={"/events/" + event.id}>{event.name}</Link>
                  </h2>
                  <p>{event.type}</p>
                </div>
                <span className="finance-tag">
                  {event.archived ? "Archived" : event.status}
                </span>
              </div>
              <p>
                {dayLabel(event.start)} – {dayLabel(event.end)}
              </p>
              <dl className="finance-facts">
                <div>
                  <dt>Planned budget</dt>
                  <dd>{budgetAmount(event.budget)}</dd>
                </div>
                <div>
                  <dt>Net spending</dt>
                  <dd>{inr(finance.netSpent)}</dd>
                </div>
                <div>
                  <dt>Remaining budget</dt>
                  <dd>
                    {event.budget === null
                      ? "—"
                      : inr(event.budget - finance.netSpent)}
                  </dd>
                </div>
                <div>
                  <dt>Utilization</dt>
                  <dd>{utilization(finance.netSpent, event.budget)}</dd>
                </div>
                <div>
                  <dt>Pending vendors</dt>
                  <dd>{inr(finance.pending)}</dd>
                </div>
                <div>
                  <dt>Transactions</dt>
                  <dd>{finance.rows.length}</dd>
                </div>
              </dl>
              <div className="finance-actions">
                <Button asChild>
                  <Link to={"/events/" + event.id}>View event</Link>
                </Button>
                <Button onClick={() => setEditing(event)}>Edit</Button>
                <Button
                  variant="ghost"
                  onClick={() =>
                    event.archived
                      ? run({
                          kind: "save-event",
                          event: { ...event, archived: false },
                        })
                      : setArchive(event)
                  }
                >
                  {event.archived ? "Restore event" : "Archive event"}
                </Button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="panel">
          <EmptyState
            title="No matching events"
            description="Change the filters or create a new event."
          >
            <Button
              onClick={() => {
                setSearch("");
                setType("");
                setStatus("");
                setFrom("");
                setTo("");
              }}
            >
              Clear filters
            </Button>
          </EmptyState>
        </div>
      )}
      {form && (
        <EventForm
          current={form === "new" ? undefined : form}
          onClose={close}
          onSaved={
            form === "new" ? (id) => navigate("/events/" + id) : undefined
          }
        />
      )}
      {archive && (
        <ConfirmAction
          title={"Archive " + archive.name + "?"}
          description="Ledger history stays visible. Archived events are hidden from new expense selections."
          label="Archive event"
          onClose={() => setArchive(undefined)}
          onConfirm={async () => {
            if (
              !(await run({
                kind: "save-event",
                event: { ...archive, archived: true },
              }))
            )
              setArchive(undefined);
          }}
        />
      )}
    </div>
  );
}
