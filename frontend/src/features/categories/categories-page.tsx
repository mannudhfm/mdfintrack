import { useState, type FormEvent } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { useAppSelector, useFinancialCommand } from "@/app/store";
import {
  ConfirmAction,
  EmptyState,
  FinanceDialog,
  FinanceIcon,
  PageHeader,
  SummaryCards,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import {
  indexById,
  monthRange,
  totalsByCategory,
  transactionCategory,
  withinRange,
} from "@/features/financial/calculations";
import {
  UNCATEGORIZED,
  categorySchema,
  iconNames,
  palette,
  type Category,
  type Subcategory,
} from "@/features/financial/model";
import { inr, monthLabel } from "@/utils/format";

function CategoryForm({
  current,
  onClose,
}: {
  current?: Category;
  onClose: () => void;
}) {
  const data = useAppSelector((state) => state.financial.data);
  const run = useFinancialCommand(true);
  const [subs, setSubs] = useState<Subcategory[]>(current?.subcategories ?? []);
  const [error, setError] = useState("");
  const index = indexById(data.transactions);
  const hasHistory = data.transactions.some(
    (row) =>
      transactionCategory(row, index)?.categoryId === current?.id && current,
  );
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const parsed = categorySchema.safeParse({
      id: current?.id ?? nanoid(),
      name: fields.get("name"),
      type:
        hasHistory || current?.id === UNCATEGORIZED
          ? current?.type
          : fields.get("type"),
      color: fields.get("color"),
      icon: fields.get("icon"),
      description: fields.get("description"),
      archived: current?.archived ?? false,
      subcategories: subs,
    });
    if (!parsed.success) {
      setError("Enter a name for the category and every subcategory.");
      return;
    }
    const saving = run({ kind: "save-category", category: parsed.data });
    const issue = saving instanceof Promise ? await saving : saving;
    if (issue) setError(issue);
    else onClose();
  }
  return (
    <FinanceDialog
      title={current ? "Edit category" : "Add category"}
      description="Organize income and expenses with stable categories and subcategories."
      onClose={onClose}
    >
      <form className="finance-form" onSubmit={save}>
        <div className="finance-fields">
          <label>
            Category name
            <input
              name="name"
              required
              defaultValue={current?.name}
              maxLength={80}
            />
          </label>
          <label>
            Category type
            <select
              name="type"
              defaultValue={current?.type ?? "expense"}
              disabled={hasHistory || current?.id === UNCATEGORIZED}
            >
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
          </label>
          <label>
            Icon
            <select name="icon" defaultValue={current?.icon ?? "tag"}>
              {iconNames.map((name) => (
                <option key={name}>{name}</option>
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
          Description
          <textarea
            name="description"
            rows={2}
            defaultValue={current?.description}
            maxLength={500}
          />
        </label>
        <div className="finance-inline">
          <h3>Subcategories</h3>
          <Button
            onClick={() =>
              setSubs([...subs, { id: nanoid(), name: "", archived: false }])
            }
          >
            Add subcategory
          </Button>
        </div>
        {subs.map((sub, i) => {
          const count = data.transactions.filter((row) => {
            const item = transactionCategory(row, index);
            return (
              item?.categoryId === current?.id && item?.subcategoryId === sub.id
            );
          }).length;
          const existing = current?.subcategories.some(
            ({ id }) => id === sub.id,
          );
          return (
            <div className="subcategory-edit" key={sub.id}>
              <div>
                <label>
                  Subcategory {i + 1}
                  <input
                    aria-describedby={"sub-info-" + sub.id}
                    value={sub.name}
                    required
                    maxLength={80}
                    onChange={(event) =>
                      setSubs(
                        subs.map((item) =>
                          item.id === sub.id
                            ? { ...item, name: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
                <small id={"sub-info-" + sub.id}>
                  {count} transactions{sub.archived ? " · Archived" : ""}
                </small>
              </div>
              <Button
                onClick={() =>
                  setSubs(
                    existing
                      ? subs.map((item) =>
                          item.id === sub.id
                            ? { ...item, archived: !item.archived }
                            : item,
                        )
                      : subs.filter(({ id }) => id !== sub.id),
                  )
                }
              >
                {existing ? (sub.archived ? "Restore" : "Archive") : "Remove"}
              </Button>
            </div>
          );
        })}
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={run.pending}>
            Save category
          </Button>
        </div>
      </form>
    </FinanceDialog>
  );
}

export function CategoriesPage() {
  const data = useAppSelector((state) => state.financial.data);
  const month = useAppSelector((state) => state.workspace.month);
  const run = useFinancialCommand();
  const [search, setSearch] = useState("");
  const [type, setType] = useState("all");
  const [status, setStatus] = useState("all");
  const [form, setForm] = useState<Category | "new" | null>(null);
  const [archive, setArchive] = useState<Category | null>(null);
  const index = indexById(data.transactions);
  const counts = totalsByCategory(data.transactions, index, "all", true);
  const totals = totalsByCategory(
    withinRange(data.transactions, monthRange(month)),
    index,
    "all",
    true,
  );
  const categories = data.categories.filter(
    (item) =>
      (type === "all" || item.type === type) &&
      (status === "all" || item.archived === (status === "archived")) &&
      [item.name, ...item.subcategories.map(({ name }) => name)].some((name) =>
        name.toLowerCase().includes(search.trim().toLowerCase()),
      ),
  );
  return (
    <div className="finance-page">
      <PageHeader
        title="Categories"
        description="Manage how income and expenses are grouped across MD FinTrack."
      >
        <Button variant="primary" onClick={() => setForm("new")}>
          <Plus size={17} /> Add category
        </Button>
      </PageHeader>
      <SummaryCards
        items={[
          { label: "Total categories", value: data.categories.length },
          {
            label: "Expense categories",
            value: data.categories.filter(({ type }) => type === "expense")
              .length,
          },
          {
            label: "Income categories",
            value: data.categories.filter(({ type }) => type === "income")
              .length,
          },
          {
            label: "Archived categories",
            value: data.categories.filter(({ archived }) => archived).length,
          },
        ]}
      />
      <div className="panel finance-filter-fields">
        <label>
          Search categories
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Category or subcategory"
          />
        </label>
        <label>
          Category type
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="all">All types</option>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </label>
      </div>
      {categories.length ? (
        <div className="finance-card-grid">
          {categories.map((category) => (
            <article className="panel finance-record" key={category.id}>
              <div className="finance-inline">
                <FinanceIcon icon={category.icon} color={category.color} />
                <div className="finance-grow">
                  <h2>{category.name}</h2>
                  <p>
                    {category.subcategories.length} subcategories ·{" "}
                    {counts.get(category.id)?.count ?? 0} transactions
                  </p>
                </div>
                <span
                  className={
                    "finance-tag " +
                    (category.type === "income" ? "positive" : "")
                  }
                >
                  {category.archived
                    ? "Archived"
                    : category.type === "income"
                      ? "Income"
                      : "Expense"}
                </span>
              </div>
              <div className="finance-balance">
                <strong>{inr(totals.get(category.id)?.amount ?? 0)}</strong>
                <small>{monthLabel(month)}</small>
              </div>
              <div className="finance-actions">
                <Button onClick={() => setForm(category)}>Edit</Button>
                <Button asChild variant="ghost">
                  <Link
                    to={
                      "/transactions?category=" +
                      encodeURIComponent(category.id)
                    }
                  >
                    View transactions
                  </Link>
                </Button>
                {category.id !== UNCATEGORIZED && (
                  <Button
                    variant="ghost"
                    onClick={() =>
                      category.archived
                        ? run({
                            kind: "save-category",
                            category: { ...category, archived: false },
                          })
                        : setArchive(category)
                    }
                  >
                    {category.archived ? "Restore" : "Archive"}
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="panel">
          <EmptyState
            title="No matching categories"
            description="Change the filters or create a category."
          />
        </div>
      )}
      {form && (
        <CategoryForm
          current={form === "new" ? undefined : form}
          onClose={() => setForm(null)}
        />
      )}
      {archive && (
        <ConfirmAction
          title={"Archive " + archive.name + "?"}
          description="Historical transactions will still display this category."
          label="Archive category"
          onClose={() => setArchive(null)}
          onConfirm={async () => {
            if (
              !(await run({
                kind: "save-category",
                category: { ...archive, archived: true },
              }))
            )
              setArchive(null);
          }}
        />
      )}
    </div>
  );
}
