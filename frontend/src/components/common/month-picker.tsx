import { CalendarDays, ChevronDown } from "lucide-react";
import { useAppDispatch, useAppSelector, selectMonth } from "@/app/store";
import { selectableMonths } from "@/mocks/ledger";
import { dateOnly, offsetPeriod } from "@/features/financial/calculations";
import { monthSchema } from "@/features/financial/model";
import { monthLabel } from "@/utils/format";

export function MonthPicker({
  label = "Dashboard month",
  calendar = false,
  onChange,
}: {
  label?: string;
  calendar?: boolean;
  onChange?: () => void;
}) {
  const month = useAppSelector((state) => state.workspace.month);
  const transactions = useAppSelector(
    (state) => state.financial.data.transactions,
  );
  const dispatch = useAppDispatch();
  if (calendar)
    return (
      <label className="finance-month-field">
        {label}
        <input
          type="month"
          value={month}
          onChange={(event) => {
            dispatch(selectMonth(event.target.value));
            onChange?.();
          }}
        />
      </label>
    );
  const months = [
    ...new Set([
      ...selectableMonths,
      ...transactions.map(({ date }) => date.slice(0, 7)),
      dateOnly(new Date()).slice(0, 7),
      offsetPeriod(month, 1),
      month,
      offsetPeriod(month, -1),
    ]),
  ]
    .filter((value) => monthSchema.safeParse(value).success)
    .sort()
    .reverse();
  return (
    <div className="select-control month-picker">
      <CalendarDays size={16} aria-hidden="true" />
      <select
        aria-label={label}
        value={month}
        onChange={(event) => dispatch(selectMonth(event.target.value))}
      >
        {months.map((item) => (
          <option key={item} value={item}>
            {monthLabel(item)}
          </option>
        ))}
      </select>
      <ChevronDown size={13} aria-hidden="true" />
    </div>
  );
}
