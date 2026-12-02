import { useRef, useState, type ReactNode } from "react";
import {
  Banknote,
  Car,
  CreditCard,
  HeartPulse,
  House,
  Landmark,
  PiggyBank,
  ShoppingBag,
  Tag,
  Utensils,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  transactionLabels,
  type Transaction,
} from "@/features/financial/model";
import { dayLabel, inr } from "@/utils/format";

const icons = {
  wallet: Wallet,
  home: House,
  food: Utensils,
  car: Car,
  heart: HeartPulse,
  shopping: ShoppingBag,
  bank: Landmark,
  savings: PiggyBank,
  card: CreditCard,
  cash: Banknote,
  tag: Tag,
};
export function FinanceIcon({
  icon,
  color,
}: {
  icon: keyof typeof icons;
  color: string;
}) {
  const Icon = icons[icon];
  return (
    <span className="finance-icon" style={{ backgroundColor: color + "30" }}>
      <Icon size={18} aria-hidden="true" />
    </span>
  );
}
export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className="finance-heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {children && <div className="finance-actions">{children}</div>}
    </header>
  );
}
export function SummaryCards({
  items,
}: {
  items: { label: string; value: string | number; tone?: string }[];
}) {
  return (
    <div className="finance-summary">
      {items.map(({ label, value, tone }) => (
        <section className="panel finance-stat" key={label}>
          <h2>{label}</h2>
          <strong className={tone}>{value}</strong>
        </section>
      ))}
    </div>
  );
}
export function FinanceDialog({
  title,
  description,
  onClose,
  children,
  drawer = false,
}: {
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
  drawer?: boolean;
}) {
  const [trigger] = useState(() =>
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      description={description}
      className={drawer ? "finance-drawer" : "finance-dialog"}
      restoreFocus={trigger}
    >
      {children}
    </Dialog>
  );
}
export function ConfirmAction({
  title,
  description,
  label,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  label: string;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  async function confirm() {
    if (active.current) return;
    active.current = true;
    setPending(true);
    try {
      await onConfirm();
    } finally {
      active.current = false;
      setPending(false);
    }
  }
  return (
    <FinanceDialog
      title={title}
      description={description}
      onClose={() => {
        if (!active.current) onClose();
      }}
    >
      <div className="dialog-actions">
        <Button onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button variant="primary" onClick={confirm} disabled={pending}>
          {pending ? "Working…" : label}
        </Button>
      </div>
    </FinanceDialog>
  );
}
export function EmptyState({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="finance-empty">
      <h2>{title}</h2>
      <p>{description}</p>
      {children}
    </div>
  );
}
export function TransactionAmount({ row }: { row: Transaction }) {
  const tone =
    row.type === "expense"
      ? "negative"
      : row.type === "transfer"
        ? ""
        : "positive";
  const prefix =
    row.type === "expense" ? "−" : row.type === "transfer" ? "" : "+";
  return (
    <strong className={"transaction-amount " + tone}>
      {prefix}
      {inr(row.amountInPaise)}
    </strong>
  );
}
export function TransactionList({
  rows,
  onSelect,
}: {
  rows: Transaction[];
  onSelect?: (row: Transaction) => void;
}) {
  return rows.length ? (
    <ul className="finance-history">
      {rows.map((row) => (
        <li key={row.id}>
          <div>
            {onSelect ? (
              <button
                type="button"
                className="text-button"
                onClick={() => onSelect(row)}
              >
                {row.merchant}
              </button>
            ) : (
              <strong>{row.merchant}</strong>
            )}
            <small>
              {dayLabel(row.date)} · {transactionLabels[row.type]}
            </small>
          </div>
          <TransactionAmount row={row} />
        </li>
      ))}
    </ul>
  ) : (
    <p className="empty-text">No transactions in this view.</p>
  );
}
