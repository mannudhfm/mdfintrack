import { pdfSourceLabel } from "@/features/statement-import/source-location";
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
  transactionLabels,
  type Transaction,
} from "@/features/financial/model";
import { dayLabel } from "@/utils/format";

export function TransactionDetails({
  row,
  onClose,
  onEdit,
  onDelete,
  onRefund,
  onDetach,
  related,
}: {
  row: Transaction;
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onRefund?: () => void;
  onDetach?: () => void;
  related?: readonly Transaction[];
}) {
  const { transactions, accounts, categories, events, vendors, contributions } =
    useAppSelector((state) => state.financial.data);
  const index = indexById(
    related ? [...transactions, ...related] : transactions,
  );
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
      {
        demo: "Demo seed",
        manual: "Manual entry",
        statement: "Statement",
        statement_import: row.statement?.statementKey.startsWith("csv:")
          ? "CSV statement import"
          : row.statement?.statementKey.startsWith("xlsx:")
            ? "XLSX statement import"
            : row.statement?.statementKey.startsWith("pdf:")
              ? "PDF statement import"
              : "Demo statement import",
      }[row.source],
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
  const eventId =
    expense?.eventId ?? (row.type === "income" ? row.eventId : undefined);
  if (eventId)
    facts.push(["Event", events.find(({ id }) => id === eventId)?.name ?? "—"]);
  if (expense?.vendorId)
    facts.push([
      "Vendor",
      vendors.find(({ id }) => id === expense.vendorId)?.name ?? "—",
    ]);
  if (row.type === "income" && row.contributionId)
    facts.push([
      "Contribution",
      contributions.find(({ id }) => id === row.contributionId)?.name ?? "—",
    ]);
  if (row.statement)
    facts.push(
      ["Original statement description", row.statement.description],
      ["Import batch", row.statement.batchId],
    );
  const pdfSource = row.statement && pdfSourceLabel(row.statement.rowId);
  if (pdfSource) facts.push(["Statement location", pdfSource]);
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
      {(onEdit || onDelete || onRefund || onDetach) && (
        <div className="finance-actions">
          {onRefund && <Button onClick={onRefund}>Record refund</Button>}
          {onDetach && (
            <Button onClick={onDetach}>Remove event association</Button>
          )}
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
