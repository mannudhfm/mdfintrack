import { useEffect, useRef, useState, type FormEvent } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { useFinancialCommand } from "@/app/store";
import { Button } from "@/components/ui/button";
import { dateOnly } from "@/features/financial/calculations";
import {
  accountLabels,
  accountSchema,
  accountTypes,
  iconNames,
  palette,
  rupeesToPaise,
  type Account,
  type AccountType,
} from "@/features/financial/model";

export function AccountForm({
  current,
  hasHistory = false,
  openingDate,
  revision,
  focusName = false,
  onClose,
  onSaved,
}: {
  current?: Account;
  hasHistory?: boolean;
  openingDate?: string;
  revision?: number;
  focusName?: boolean;
  onClose: () => void;
  onSaved?: (id: string, revision?: number) => void;
}) {
  const run = useFinancialCommand(true);
  const [id] = useState(() => current?.id ?? nanoid());
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusName) return;
    // Let the inline transaction panel finish hiding its focused trigger.
    const frame = requestAnimationFrame(() => nameInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focusName]);
  const [type, setType] = useState<AccountType>(current?.type ?? "bank");
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? "").trim();
    const billingDay = value("billingDay");
    const dueDay = value("dueDay");
    const data = accountSchema.safeParse({
      id,
      name: value("name"),
      type,
      institution: value("institution"),
      openingBalance: rupeesToPaise(value("opening"), type !== "credit"),
      openingDate: value("date"),
      lastFour: value("lastFour"),
      notes: value("notes"),
      icon: value("icon"),
      color: value("color"),
      archived: current?.archived ?? false,
      ...(type === "credit"
        ? {
            creditLimit: rupeesToPaise(value("limit")),
            billingDay: billingDay ? Number(billingDay) : undefined,
            dueDay: dueDay ? Number(dueDay) : undefined,
          }
        : {}),
    });
    if (!data.success) {
      setError(
        "Check the account name, date, monetary amounts and optional card details.",
      );
      return;
    }
    let committedId = data.data.id;
    let committedRevision: number | undefined;
    const saving = run(
      { kind: "save-account", account: data.data },
      undefined,
      {
        revision,
        received: (receipt) => {
          committedId = receipt.id ?? committedId;
          committedRevision = receipt.revision;
        },
      },
    );
    const issue = saving instanceof Promise ? await saving : saving;
    if (issue) setError(issue);
    else if (onSaved) onSaved(committedId, committedRevision);
    else onClose();
  }
  return (
    <form className="finance-form" onSubmit={save}>
      <div className="finance-fields">
        <label>
          Account name
          <input
            name="name"
            ref={nameInput}
            defaultValue={current?.name}
            maxLength={80}
            required
          />
        </label>
        <label>
          Account type
          <select
            value={type}
            disabled={hasHistory}
            onChange={(e) => setType(e.target.value as AccountType)}
          >
            {accountTypes
              .filter((key) => key !== "loan")
              .map((key) => (
                <option value={key} key={key}>
                  {accountLabels[key]}
                </option>
              ))}
          </select>
        </label>
        <label>
          Institution
          <input
            name="institution"
            defaultValue={current?.institution}
            maxLength={80}
          />
        </label>
        <label>
          Last four digits
          <input
            name="lastFour"
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            defaultValue={current?.lastFour}
          />
        </label>
        <label>
          {type === "credit" ? "Opening outstanding" : "Opening balance"}
          <input
            name="opening"
            inputMode="decimal"
            defaultValue={(current?.openingBalance ?? 0) / 100}
            readOnly={hasHistory}
            required
          />
        </label>
        <label>
          Opening balance date
          <input
            name="date"
            type="date"
            defaultValue={
              current?.openingDate ?? openingDate ?? dateOnly(new Date())
            }
            readOnly={hasHistory}
            required
            aria-describedby="account-opening-date-help"
          />
          <small id="account-opening-date-help">
            {hasHistory
              ? "This date is fixed once the account has transaction history."
              : "Enter the date the opening balance applies to. Transactions can be dated on or after this day."}
          </small>
        </label>
        <label>
          Icon
          <select name="icon" defaultValue={current?.icon ?? "wallet"}>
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
            defaultValue={current?.color ?? palette[2]}
          />
        </label>
        {type === "credit" && (
          <>
            <label>
              Credit limit
              <input
                name="limit"
                inputMode="decimal"
                defaultValue={
                  current?.creditLimit ? current.creditLimit / 100 : ""
                }
                required
              />
            </label>
            <label>
              Billing day
              <input
                name="billingDay"
                type="number"
                min={1}
                max={31}
                defaultValue={current?.billingDay}
              />
            </label>
            <label>
              Payment due day
              <input
                name="dueDay"
                type="number"
                min={1}
                max={31}
                defaultValue={current?.dueDay}
              />
            </label>
          </>
        )}
      </div>
      {hasHistory && (
        <p className="empty-text">
          Account type and opening details are fixed while this account has
          transaction history.
        </p>
      )}
      <label>
        Notes
        <textarea
          name="notes"
          rows={2}
          defaultValue={current?.notes}
          maxLength={500}
        />
      </label>
      {error && (
        <p role="alert" className="negative">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={run.pending}>
          Save account
        </Button>
      </div>
    </form>
  );
}
