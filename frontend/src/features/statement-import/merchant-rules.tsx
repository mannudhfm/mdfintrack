import { useMemo, useState, type FormEvent } from "react";
import { createCategorizer } from "./categorization";
import type { ReviewRow } from "./import-review";
import { normalize } from "./statement-text";
import { nanoid } from "@reduxjs/toolkit";
import { useAppSelector, useFinancialCommand } from "@/app/store";
import { FinanceDialog } from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import {
  CONTRIBUTION_CATEGORY,
  merchantRuleSchema,
  type MerchantRule,
} from "@/features/financial/model";

function RuleForm({
  current,
  onDone,
}: {
  current?: MerchantRule;
  onDone: () => void;
}) {
  const data = useAppSelector((state) => state.financial.data),
    run = useFinancialCommand(true);
  const [direction, setDirection] = useState(current?.direction ?? "debit");
  const [category, setCategory] = useState(current?.categoryId ?? "");
  const [issue, setIssue] = useState("");
  const categories = data.categories.filter(
    (item) =>
      !item.archived &&
      item.id !== CONTRIBUTION_CATEGORY &&
      item.type === (direction === "debit" ? "expense" : "income"),
  );
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const pick = (name: string) => String(f.get(name) ?? "").trim();
    const parsed = merchantRuleSchema.safeParse({
      id: current?.id ?? nanoid(),
      match: pick("match"),
      mode: pick("mode"),
      direction,
      categoryId: category,
      subcategoryId: pick("sub") || undefined,
      accountId: pick("account") || undefined,
      priority: Number(pick("priority")),
      active: f.has("active"),
    });
    if (!parsed.success) {
      setIssue(
        "Enter a merchant pattern, compatible category, and priority from 0 to 999.",
      );
      return;
    }
    const saving = run({ kind: "save-rule", rule: parsed.data });
    const error = saving instanceof Promise ? await saving : saving;
    if (error) setIssue(error);
    else onDone();
  }
  return (
    <form className="finance-form" onSubmit={save}>
      <div className="finance-fields">
        <label>
          Match text
          <input
            name="match"
            defaultValue={current?.match}
            required
            maxLength={80}
          />
        </label>
        <label>
          Match type
          <select name="mode" defaultValue={current?.mode ?? "contains"}>
            <option value="contains">Contains text</option>
            <option value="exact">Exact match</option>
          </select>
        </label>
        <label>
          Direction
          <select
            value={direction}
            onChange={(e) => {
              setDirection(e.target.value as typeof direction);
              setCategory("");
            }}
          >
            <option value="debit">Debit</option>
            <option value="credit">Credit</option>
          </select>
        </label>
        <label>
          Account scope
          <select name="account" defaultValue={current?.accountId ?? ""}>
            <option value="">All accounts</option>
            {data.accounts
              .filter(({ archived }) => !archived)
              .map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Category
          <select
            required
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">
              {current?.categoryId &&
              !categories.some(({ id }) => id === current.categoryId)
                ? "Choose a replacement for the archived category"
                : "Choose category"}
            </option>
            {categories.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Subcategory
          <select
            name="sub"
            key={category}
            defaultValue={
              current?.categoryId === category
                ? (current?.subcategoryId ?? "")
                : ""
            }
          >
            <option value="">None</option>
            {categories
              .find(({ id }) => id === category)
              ?.subcategories.filter(({ archived }) => !archived)
              .map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Priority
          <input
            name="priority"
            type="number"
            min={0}
            max={999}
            defaultValue={current?.priority ?? 50}
            required
          />
        </label>
        <label className="phase3-check">
          <input
            name="active"
            type="checkbox"
            defaultChecked={current?.active ?? true}
          />{" "}
          Active
        </label>
      </div>
      {issue && (
        <p className="negative" role="alert">
          {issue}
        </p>
      )}
      <div className="dialog-actions">
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={run.pending}>
          Save rule
        </Button>
      </div>
    </form>
  );
}

export function MerchantRules({
  onClose,
  rows = [],
}: {
  onClose: () => void;
  rows?: ReviewRow[];
}) {
  const data = useAppSelector((state) => state.financial.data),
    run = useFinancialCommand();
  const [editing, setEditing] = useState<MerchantRule | "new">();
  const [removing, setRemoving] = useState<MerchantRule>();
  const rules = [...data.merchantRules].sort(
    (a, b) => b.priority - a.priority || a.match.localeCompare(b.match),
  );
  const matches = useMemo(() => {
    const counts = new Map<string, number>();
    if (!rows.length) return counts;
    const categorize = createCategorizer(data);
    for (const row of rows) {
      const id = categorize(row, row.accountId).ruleId;
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [data, rows]);
  return (
    <FinanceDialog
      title="Manage merchant rules"
      description="Priority wins. Account-specific and exact matches break ties. Rules apply to the next extraction."
      onClose={onClose}
    >
      {editing ? (
        <RuleForm
          current={editing === "new" ? undefined : editing}
          onDone={() => setEditing(undefined)}
        />
      ) : removing ? (
        <div className="finance-form">
          <p>
            Delete the rule for {removing.match}? Existing ledger
            classifications stay as recorded.
          </p>
          <div className="dialog-actions">
            <Button onClick={() => setRemoving(undefined)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={async () => {
                if (!(await run({ kind: "delete-rule", id: removing.id })))
                  setRemoving(undefined);
              }}
            >
              Delete rule
            </Button>
          </div>
        </div>
      ) : (
        <div className="event-section">
          <div className="finance-actions">
            <Button variant="primary" onClick={() => setEditing("new")}>
              Add rule
            </Button>
          </div>
          {rules.length ? (
            rules.map((rule) => {
              const category = data.categories.find(
                ({ id }) => id === rule.categoryId,
              );
              const sub = category?.subcategories.find(
                ({ id }) => id === rule.subcategoryId,
              );
              const usable =
                category &&
                !category.archived &&
                (!rule.subcategoryId || (sub && !sub.archived));
              const label = normalize(rule.match);
              const overlapping = rules.filter(
                (other) =>
                  other.id !== rule.id &&
                  other.active &&
                  rule.active &&
                  other.direction === rule.direction &&
                  (!other.accountId ||
                    !rule.accountId ||
                    other.accountId === rule.accountId) &&
                  (normalize(other.match) === label ||
                    (other.mode === "contains" &&
                      (" " + label + " ").includes(
                        " " + normalize(other.match) + " ",
                      )) ||
                    (rule.mode === "contains" &&
                      (" " + normalize(other.match) + " ").includes(
                        " " + label + " ",
                      ))) &&
                  (other.categoryId !== rule.categoryId ||
                    other.subcategoryId !== rule.subcategoryId),
              );
              return (
                <div className="event-data-row" key={rule.id}>
                  <div className="finance-grow">
                    <strong>{rule.match}</strong>
                    <small>
                      {rule.mode} · {rule.direction} · {category?.name}
                      {sub ? " / " + sub.name : ""} · Priority {rule.priority}
                    </small>
                    {rows.length > 0 && (
                      <small>
                        {matches.get(rule.id) ?? 0} matching rows in this draft
                      </small>
                    )}
                    {overlapping.length > 0 && (
                      <small>
                        Conflicts with{" "}
                        {overlapping.map(({ match }) => match).join(", ")}.
                      </small>
                    )}
                  </div>
                  <span className="finance-tag">
                    {!usable
                      ? "Archived target"
                      : rule.active
                        ? "Active"
                        : "Disabled"}
                  </span>
                  <div className="finance-actions">
                    <Button onClick={() => setEditing(rule)}>Edit</Button>
                    <Button
                      disabled={!usable && !rule.active}
                      onClick={() =>
                        run({
                          kind: "save-rule",
                          rule: { ...rule, active: !rule.active },
                        })
                      }
                    >
                      {rule.active ? "Disable" : "Enable"}
                    </Button>
                    <Button variant="ghost" onClick={() => setRemoving(rule)}>
                      Delete
                    </Button>
                  </div>
                </div>
              );
            })
          ) : (
            <p className="empty-text">No saved merchant rules.</p>
          )}
        </div>
      )}
    </FinanceDialog>
  );
}
