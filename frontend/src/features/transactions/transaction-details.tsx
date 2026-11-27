import { useAppSelector } from "@/app/store";
import {
  FinanceDialog,
  TransactionAmount,
} from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import {
  indexById,
  originalExpense,
  transactionCategory,
} from "@/features/financial/calculations";
import {
  eventNames,
  transactionLabels,
  type Transaction,
} from "@/features/financial/model";
import { dayLabel } from "@/utils/format";

export function TransactionDetails({
  row,
  onClose,
  onEdit,
  onDelete,
}: {
  row: Transaction;
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const { transactions, accounts, categories } = useAppSelector(
    (state) => state.financial.data,
  );
  const index = indexById(transactions);
  const expense = originalExpense(row, index);
  const group = transactionCategory(row, index);
  const category = categories.find(({ id }) => id === group?.categoryId);
  const sub = category?.subcategories.find(
    ({ id }) => id === group?.subcategoryId,
  );
  const accountName = (id: string) =>
    accounts.find((item) => item.id === id)?.name ?? "—";
  const time = (value: string) =>
    new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  const facts: [string, string][] = [
    ["Date", dayLabel(row.date)],
    ["Merchant or recipient", row.merchant],
    ["Type", transactionLabels[row.type]],
    ["Account", accountName(row.accountId)],
    ["Payment method", row.paymentMethod],
    [
      "Source",
      { demo: "Demo seed", manual: "Manual entry", statement: "Statement" }[
        row.source
      ],
    ],
    ["Category", category?.name ?? "—"],
    ["Subcategory", sub?.name ?? "—"],
    ["Description", row.description || "—"],
    ["Notes", row.notes || "—"],
    ["Created", time(row.createdAt)],
    ["Updated", time(row.updatedAt)],
  ];
  if (row.type === "transfer")
    facts.push(["Destination account", accountName(row.destinationAccountId)]);
  if (expense?.eventId) facts.push(["Event", eventNames[expense.eventId]]);
  if (row.type === "refund" && expense)
    facts.push([
      "Original expense",
      expense.merchant + " · " + dayLabel(expense.date),
    ]);
  if (row.externalId) facts.push(["External reference", row.externalId]);
  return (
    <FinanceDialog
      drawer
      title={row.merchant}
      description="Transaction details"
      onClose={onClose}
    >
      <div className="finance-inline">
        <span className="finance-tag">{transactionLabels[row.type]}</span>
        <TransactionAmount row={row} />
      </div>
      <dl className="finance-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {(onEdit || onDelete) && (
        <div className="finance-actions">
          {onEdit && <Button onClick={onEdit}>Edit transaction</Button>}
          {onDelete && (
            <Button className="negative" onClick={onDelete}>
              Delete transaction
            </Button>
          )}
        </div>
      )}
    </FinanceDialog>
  );
}
