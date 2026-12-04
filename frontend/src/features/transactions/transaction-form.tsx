import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useForm, useWatch, type FieldError } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { nanoid } from "@reduxjs/toolkit";
import { z } from "zod";
import { useAppSelector, useFinancialCommand } from "@/app/store";
import type { SaveResult } from "@/app/financial-actions";
import { financeApi } from "@/app/finance-api";
import { useWorkspaceData } from "@/app/workspace-context";
import { indexById } from "@/features/financial/calculations";
import { FinanceDialog } from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import {
  dateOnly,
  monthRange,
  remainingRefund,
} from "@/features/financial/calculations";
import {
  classifications,
  dateSchema,
  CONTRIBUTION_CATEGORY,
  paymentMethods,
  rupeesToPaise,
  transactionLabels,
  transactionTypes,
  type Expense,
  type Transaction,
  type TransactionType,
} from "@/features/financial/model";
import { dayLabel, inr } from "@/utils/format";
import { acceptsNewEventEntries } from "@/features/financial/event-calculations";
import { AccountForm } from "@/features/accounts/account-form";

export type TransactionFormRequest = {
  mode: "new" | "edit" | "duplicate";
  row?: Transaction;
  type?: TransactionType;
  accountId?: string;
  date?: string;
  eventId?: string;
  vendorId?: string;
  contributionId?: string;
  originalTransactionId?: string;
  categoryId?: string;
  subcategoryId?: string;
  paymentMethod?: Transaction["paymentMethod"];
  lockedType?: boolean;
  regularOnly?: boolean;
  merchant?: string;
  amountInPaise?: number;
};
const formSchema = z
  .object({
    type: z.enum(transactionTypes),
    amount: z.string(),
    date: dateSchema,
    merchant: z.string().trim().max(80),
    accountId: z.string().min(1, "Choose an account."),
    destinationAccountId: z.string(),
    categoryId: z.string(),
    subcategoryId: z.string(),
    expenseClassification: z.enum(classifications),
    eventId: z.string(),
    allocationId: z.string(),
    originalTransactionId: z.string(),
    description: z.string().trim().max(500),
    notes: z.string().trim().max(500),
    paymentMethod: z.enum(paymentMethods),
  })
  .superRefine((values, ctx) => {
    const fail = (path: keyof typeof values, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if ((rupeesToPaise(values.amount) ?? 0) <= 0)
      fail(
        "amount",
        "Enter a positive INR amount with up to two decimal places.",
      );
    if (values.type !== "transfer" && !values.merchant)
      fail("merchant", "Enter a merchant or source.");
    if (
      (values.type === "expense" || values.type === "income") &&
      !values.categoryId
    )
      fail("categoryId", "Choose a category.");
    if (
      values.type === "transfer" &&
      (!values.destinationAccountId ||
        values.destinationAccountId === values.accountId)
    )
      fail("destinationAccountId", "Choose a different destination account.");
    if (values.type === "refund" && !values.originalTransactionId)
      fail("originalTransactionId", "Choose the original expense.");
  });
type FormValues = z.input<typeof formSchema>;
type AccountField = "accountId" | "destinationAccountId";

function Field({
  name,
  error,
  children,
}: {
  name: string;
  error?: FieldError;
  children: ReactNode;
}) {
  return (
    <label>
      <span>{name}</span>
      {children}
      {error && (
        <small role="alert" className="negative">
          {error.message}
        </small>
      )}
    </label>
  );
}

export default function TransactionForm({
  request,
  onClose,
  onSaved,
  onCommit,
}: {
  request: TransactionFormRequest;
  onClose: () => void;
  onSaved?: () => void;
  onCommit?: (row: Transaction, revision?: number) => SaveResult;
}) {
  const data = useAppSelector((state) => state.financial.data);
  const month = useAppSelector((state) => state.workspace.month);
  const run = useFinancialCommand();
  const current = request.row;
  const editing = request.mode === "edit";
  const oldExpense =
    editing && current?.type === "expense" ? current : undefined;
  const oldReceipt =
    editing && current?.type === "income" ? current : undefined;
  const vendorId = oldExpense?.vendorId ?? request.vendorId;
  const contributionId = oldReceipt?.contributionId ?? request.contributionId;
  const linkedEventId =
    vendorId || contributionId
      ? (request.eventId ?? (oldExpense ?? oldReceipt)?.eventId)
      : undefined;
  const type = current?.type ?? request.type ?? "expense";
  const accountId =
    current?.accountId ??
    request.accountId ??
    data.accounts.find(
      ({ id, archived, type }) =>
        !archived &&
        type !== "loan" &&
        id === data.planning.preferences.defaultAccount,
    )?.id ??
    data.accounts.find(({ archived, type }) => !archived && type !== "loan")
      ?.id ??
    "";
  const today = dateOnly(new Date());
  const selectedDay =
    request.date ?? (today.startsWith(month) ? today : monthRange(month).to);
  const accountDate =
    data.accounts.find(({ id }) => id === accountId)?.openingDate ??
    selectedDay;
  const defaultCategory =
    type === "expense"
      ? (data.categories.find(
          ({ id, archived }) => id === "category-food-groceries" && !archived,
        )?.id ?? "")
      : "";
  const [defaults] = useState<FormValues>(() => ({
    type,
    amount:
      current || request.amountInPaise
        ? String((current?.amountInPaise ?? request.amountInPaise ?? 0) / 100)
        : "",
    date:
      current?.date ?? (accountDate > selectedDay ? accountDate : selectedDay),
    merchant: current?.merchant ?? request.merchant ?? "",
    description: current?.description ?? "",
    notes: current?.notes ?? "",
    paymentMethod:
      current?.paymentMethod ??
      request.paymentMethod ??
      (type === "transfer" || type === "income" ? "Bank transfer" : "UPI"),
    accountId,
    destinationAccountId:
      current?.type === "transfer" ? current.destinationAccountId : "",
    categoryId:
      current?.type === "expense" || current?.type === "income"
        ? current.categoryId
        : contributionId
          ? CONTRIBUTION_CATEGORY
          : (request.categoryId ?? defaultCategory),
    subcategoryId:
      current?.type === "expense" || current?.type === "income"
        ? (current.subcategoryId ?? "")
        : (request.subcategoryId ?? ""),
    expenseClassification:
      current?.type === "expense" ? current.expenseClassification : "essential",
    eventId:
      (current?.type === "expense" || current?.type === "income"
        ? current.eventId
        : undefined) ??
      request.eventId ??
      "",
    allocationId: oldExpense?.allocationId ?? "",
    originalTransactionId:
      current?.type === "refund"
        ? current.originalTransactionId
        : (request.originalTransactionId ?? ""),
  }));
  const {
    register,
    handleSubmit,
    control,
    setValue,
    setFocus,
    reset,
    clearErrors,
    getValues,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: defaults,
    resolver: zodResolver(formSchema),
  });
  const values = useWatch({ control });
  const [discard, setDiscard] = useState(false);
  const [issue, setIssue] = useState("");
  const workspace = useWorkspaceData();
  const openingRevision = useRef(workspace?.revision);
  const [accountSetup, setAccountSetup] = useState<AccountField>();
  const addAccountButton = useRef<HTMLButtonElement>(null);
  const accountSetupTrigger = useRef<HTMLElement | null>(null);
  const returnToAccount = useRef<{ field: AccountField; id?: string }>(
    undefined,
  );
  useLayoutEffect(() => {
    const target = returnToAccount.current;
    if (accountSetup || !target) return;
    if (target.id && !data.accounts.some(({ id }) => id === target.id)) return;
    returnToAccount.current = undefined;
    if (target.id) {
      setValue(target.field, target.id, { shouldDirty: true });
      clearErrors(target.field);
    } else {
      const trigger = accountSetupTrigger.current;
      const button = trigger?.isConnected ? trigger : addAccountButton.current;
      if (button) {
        button.focus();
        return;
      }
    }
    setFocus(target.field);
  }, [accountSetup, data.accounts, clearErrors, setFocus, setValue]);
  const [originalSearch, setOriginalSearch] = useState("");
  const [originalPage, setOriginalPage] = useState(1);
  const originalList = financeApi.useTransactionsQuery(
    {
      type: "expense",
      search: originalSearch.trim() || undefined,
      event: request.eventId,
      page: originalPage,
      pageSize: 20,
    },
    { skip: !workspace || values.type !== "refund" },
  );
  const refundLedger = workspace
    ? Array.from(
        indexById([
          ...data.transactions,
          ...(originalList.currentData?.data.related ?? []),
          ...(originalList.currentData?.data.items ?? []),
        ]).values(),
      )
    : data.transactions;
  const submitted = useRef(false);
  const oldCategory =
    current?.type === "expense" || current?.type === "income"
      ? current
      : undefined;
  const options = data.categories.filter(
    (item) =>
      item.type === values.type &&
      (contributionId
        ? item.id === CONTRIBUTION_CATEGORY
        : item.id !== CONTRIBUTION_CATEGORY) &&
      (!item.archived || (editing && item.id === oldCategory?.categoryId)),
  );
  const parent = options.find(({ id }) => id === values.categoryId);
  const subs = parent?.subcategories.filter(
    (item) =>
      !item.archived || (editing && item.id === oldCategory?.subcategoryId),
  );
  const accounts = data.accounts.filter(
    (item) =>
      (!item.archived && item.type !== "loan") ||
      (editing &&
        (item.id === current?.accountId ||
          (current?.type === "transfer" &&
            item.id === current.destinationAccountId))),
  );
  const needsAccount = accounts.length === 0;
  const needsDestination = values.type === "transfer" && accounts.length === 1;
  const accountSetupRequired = needsAccount || needsDestination;
  const accountLabel =
    values.type === "transfer"
      ? "Source account"
      : values.type === "income" || values.type === "refund"
        ? "Receiving account"
        : "Account";
  const refunds =
    values.type === "refund"
      ? refundLedger
          .filter(
            (row): row is Expense =>
              row.type === "expense" &&
              (!request.eventId || row.eventId === request.eventId) &&
              (row.id === values.originalTransactionId ||
                remainingRefund(
                  row,
                  refundLedger,
                  editing ? current?.id : undefined,
                ) > 0),
          )
          .sort((a, b) => b.date.localeCompare(a.date))
      : [];
  const original = refunds.find(
    ({ id }) => id === values.originalTransactionId,
  );
  const title = editing
    ? "Edit transaction"
    : request.mode === "duplicate"
      ? "Duplicate transaction"
      : "Add transaction";
  const changeType = (next: TransactionType) => {
    setValue("type", next, { shouldDirty: true });
    setValue("categoryId", next === defaults.type ? defaults.categoryId : "", {
      shouldDirty: true,
    });
    setValue(
      "subcategoryId",
      next === defaults.type ? defaults.subcategoryId : "",
      { shouldDirty: true },
    );
    setIssue("");
    clearErrors();
  };
  function close() {
    if (isSubmitting) return;
    if (isDirty) setDiscard(true);
    else onClose();
  }
  function closeAccount() {
    if (!accountSetup) return;
    returnToAccount.current = { field: accountSetup };
    setAccountSetup(undefined);
  }

  function openAccountSetup(trigger: HTMLElement | null) {
    accountSetupTrigger.current = trigger;
    setAccountSetup(
      needsDestination && accounts[0]?.id === values.accountId
        ? "destinationAccountId"
        : "accountId",
    );
  }

  async function save(next: FormValues) {
    if (submitted.current) return;
    const now = new Date().toISOString();
    const amount = rupeesToPaise(next.amount);
    if (amount === null) return;
    const base = {
      id: editing && current ? current.id : nanoid(),
      amountInPaise: amount,
      accountId: next.accountId,
      date: next.date,
      merchant: next.merchant || "Account transfer",
      description: next.description,
      notes: next.notes,
      paymentMethod: next.paymentMethod,
      createdAt: editing && current ? current.createdAt : now,
      updatedAt: now,
      source: editing && current ? current.source : ("manual" as const),
    };
    const categorized = {
      categoryId: next.categoryId,
      subcategoryId: next.subcategoryId || undefined,
    };
    let row: Transaction;
    switch (next.type) {
      case "expense":
        row = {
          ...base,
          ...categorized,
          type: next.type,
          expenseClassification: next.expenseClassification,
          eventId: linkedEventId ?? (next.eventId || undefined),
          vendorId,
          allocationId: next.allocationId || undefined,
        };
        break;
      case "income":
        row = {
          ...base,
          ...categorized,
          type: next.type,
          categoryId: contributionId
            ? CONTRIBUTION_CATEGORY
            : categorized.categoryId,
          eventId: contributionId ? linkedEventId : undefined,
          contributionId,
        };
        break;
      case "transfer":
        row = {
          ...base,
          type: next.type,
          destinationAccountId: next.destinationAccountId,
        };
        break;
      case "refund":
        row = {
          ...base,
          type: next.type,
          originalTransactionId: next.originalTransactionId,
        };
        break;
    }
    submitted.current = true;
    const saving = onCommit
      ? onCommit(row, openingRevision.current)
      : run({ kind: "save-transaction", row }, editing, {
          revision: openingRevision.current,
        });
    const error = saving instanceof Promise ? await saving : saving;
    if (error) {
      setIssue(error);
      submitted.current = false;
    } else {
      onSaved?.();
      onClose();
    }
  }
  return (
    <FinanceDialog
      title={accountSetup ? "Add account" : title}
      description={
        accountSetup
          ? "Set the opening balance and date. Your transaction draft stays open."
          : workspace
            ? "Record a workspace ledger entry in Indian rupees."
            : "Record a demo ledger entry in Indian rupees."
      }
      onClose={accountSetup ? closeAccount : close}
    >
      {accountSetup && (
        <AccountForm
          focusName
          openingDate={dateSchema.safeParse(values.date).data}
          revision={openingRevision.current}
          onClose={closeAccount}
          onSaved={(id, revision) => {
            openingRevision.current = revision;
            returnToAccount.current = { field: accountSetup, id };
            setIssue("");
            setAccountSetup(undefined);
          }}
        />
      )}
      {discard && (
        <div className="finance-form">
          <p role="alert">Discard your unsaved transaction changes?</p>
          <div className="dialog-actions">
            <Button onClick={() => setDiscard(false)}>Keep editing</Button>
            <Button variant="primary" onClick={onClose}>
              Discard changes
            </Button>
          </div>
        </div>
      )}
      <div hidden={Boolean(accountSetup) || discard}>
        <form
          className="finance-form"
          onSubmit={
            accountSetupRequired
              ? (event) => {
                  event.preventDefault();
                  const submitter = (event.nativeEvent as SubmitEvent)
                    .submitter;
                  openAccountSetup(
                    submitter instanceof HTMLElement ? submitter : null,
                  );
                }
              : handleSubmit(save)
          }
          noValidate
        >
          <div
            className="segments transaction-type-options"
            role="group"
            aria-label="Transaction type"
          >
            {transactionTypes.map((item) => (
              <button
                type="button"
                aria-pressed={values.type === item}
                key={item}
                disabled={
                  Boolean(request.lockedType || vendorId || contributionId) &&
                  item !== type
                }
                onClick={() => changeType(item)}
              >
                {transactionLabels[item]}
              </button>
            ))}
          </div>
          {accountSetupRequired && (
            <p className="empty-text" role="status">
              {needsAccount
                ? "Add the account used for this transaction, such as a bank account or cash. Your draft will stay open."
                : "A transfer needs two accounts. Add a second account to continue."}
            </p>
          )}
          <div className="finance-fields">
            <Field name="Amount in rupees" error={errors.amount}>
              <input
                inputMode="decimal"
                placeholder="0.00"
                aria-invalid={Boolean(errors.amount)}
                {...register("amount")}
              />
            </Field>
            <Field name="Transaction date" error={errors.date}>
              <input
                type="date"
                aria-invalid={Boolean(errors.date)}
                {...register("date")}
              />
            </Field>
            {values.type === "refund" && workspace && (
              <div className="finance-form">
                <label>
                  Search original expenses
                  <input
                    value={originalSearch}
                    onChange={(e) => {
                      setOriginalSearch(e.target.value);
                      setOriginalPage(1);
                    }}
                  />
                </label>
                {originalList.isFetching && (
                  <small role="status">Finding expenses…</small>
                )}
                {originalList.isError && (
                  <Button onClick={() => void originalList.refetch()}>
                    Retry loading expenses
                  </Button>
                )}
                <div className="finance-inline">
                  <Button
                    disabled={originalPage === 1}
                    onClick={() => setOriginalPage(originalPage - 1)}
                  >
                    Previous expenses
                  </Button>
                  <Button
                    disabled={
                      originalPage >=
                      (originalList.currentData?.data.pagination.totalPages ??
                        1)
                    }
                    onClick={() => setOriginalPage(originalPage + 1)}
                  >
                    More expenses
                  </Button>
                </div>
              </div>
            )}
            {values.type === "refund" && (
              <Field
                name="Original expense"
                error={errors.originalTransactionId}
              >
                <select
                  aria-invalid={Boolean(errors.originalTransactionId)}
                  {...register("originalTransactionId", {
                    onChange: (event) => {
                      const expense = refunds.find(
                        ({ id }) => id === event.target.value,
                      );
                      if (expense && !getValues("merchant"))
                        setValue("merchant", expense.merchant, {
                          shouldDirty: true,
                        });
                    },
                  })}
                >
                  <option value="">Choose an expense</option>
                  {refunds.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.merchant} · {dayLabel(row.date)} ·{" "}
                      {inr(
                        remainingRefund(
                          row,
                          refundLedger,
                          editing ? current?.id : undefined,
                        ),
                      )}{" "}
                      remaining
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field
              name={
                values.type === "income"
                  ? "Income source"
                  : values.type === "transfer"
                    ? "Recipient (optional)"
                    : "Merchant or recipient"
              }
              error={errors.merchant}
            >
              <input
                aria-invalid={Boolean(errors.merchant)}
                {...register("merchant")}
              />
            </Field>
            {needsAccount ? (
              <div className="finance-form">
                <span>{accountLabel}</span>
                <Button
                  ref={addAccountButton}
                  onClick={(event) => openAccountSetup(event.currentTarget)}
                >
                  Add account
                </Button>
              </div>
            ) : (
              <Field name={accountLabel} error={errors.accountId}>
                <select
                  aria-invalid={Boolean(errors.accountId)}
                  {...register("accountId")}
                >
                  <option value="">Choose an account</option>
                  {accounts.map(({ id, name, archived }) => (
                    <option key={id} value={id}>
                      {name}
                      {archived ? " (archived)" : ""}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {values.type === "transfer" &&
              !needsAccount &&
              (needsDestination ? (
                <div className="finance-form">
                  <span>Destination account</span>
                  <Button
                    ref={addAccountButton}
                    onClick={(event) => openAccountSetup(event.currentTarget)}
                  >
                    Add account
                  </Button>
                </div>
              ) : (
                <Field
                  name="Destination account"
                  error={errors.destinationAccountId}
                >
                  <select
                    aria-invalid={Boolean(errors.destinationAccountId)}
                    {...register("destinationAccountId")}
                  >
                    <option value="">Choose an account</option>
                    {accounts
                      .filter(
                        ({ id, archived }) =>
                          id !== values.accountId &&
                          (!archived ||
                            (editing &&
                              current?.type === "transfer" &&
                              id === current.destinationAccountId)),
                      )
                      .map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                  </select>
                </Field>
              ))}
            <Field name="Payment method">
              <select {...register("paymentMethod")}>
                {paymentMethods.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </Field>
            {(values.type === "expense" || values.type === "income") && (
              <>
                <Field
                  name={
                    values.type === "expense"
                      ? "Expense category"
                      : "Income category"
                  }
                  error={errors.categoryId}
                >
                  <select
                    aria-invalid={Boolean(errors.categoryId)}
                    {...register("categoryId", {
                      onChange: () =>
                        setValue("subcategoryId", "", { shouldDirty: true }),
                    })}
                  >
                    <option value="">Choose a category</option>
                    {options.map(({ id, name, archived }) => (
                      <option key={id} value={id}>
                        {name}
                        {archived ? " (archived)" : ""}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field name="Subcategory">
                  <select
                    disabled={!subs?.length}
                    {...register("subcategoryId")}
                  >
                    <option value="">None</option>
                    {subs?.map(({ id, name, archived }) => (
                      <option key={id} value={id}>
                        {name}
                        {archived ? " (archived)" : ""}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            )}
            {values.type === "expense" && (
              <>
                <Field name="Classification">
                  <select {...register("expenseClassification")}>
                    {classifications.map((item) => (
                      <option key={item} value={item}>
                        {item === "essential" ? "Essential" : "Non-essential"}
                      </option>
                    ))}
                  </select>
                </Field>
                {!request.regularOnly && (
                  <Field name="Expense association">
                    <select
                      {...register("eventId", {
                        onChange: () =>
                          setValue("allocationId", "", { shouldDirty: true }),
                      })}
                      disabled={Boolean(vendorId)}
                    >
                      <option value="">Regular expense</option>
                      {data.events
                        .filter(
                          (event) =>
                            acceptsNewEventEntries(event) ||
                            event.id === oldExpense?.eventId,
                        )
                        .map(({ id, name }) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                    </select>
                  </Field>
                )}
                {values.eventId && (
                  <Field name="Event budget allocation">
                    <select {...register("allocationId")}>
                      <option value="">Match category automatically</option>
                      {data.allocations
                        .filter(
                          ({ eventId, archived, id }) =>
                            eventId === values.eventId &&
                            (!archived || id === oldExpense?.allocationId),
                        )
                        .map(({ id, label, archived }) => (
                          <option value={id} key={id}>
                            {label}
                            {archived ? " (removed)" : ""}
                          </option>
                        ))}
                    </select>
                  </Field>
                )}
              </>
            )}
          </div>
          {values.type === "refund" &&
            !refunds.length &&
            !originalList.isFetching &&
            !originalList.isError && (
              <p className="empty-text">
                A refund needs an original expense with an amount remaining to
                refund.
                {originalSearch
                  ? " Try a different search."
                  : " Record the expense first if it is missing."}
              </p>
            )}
          {original && (
            <p className="empty-text">
              The refund uses the original expense category and posts on the
              refund date.
            </p>
          )}
          <Field name="Description" error={errors.description}>
            <input maxLength={500} {...register("description")} />
          </Field>
          <Field name="Notes" error={errors.notes}>
            <textarea rows={2} maxLength={500} {...register("notes")} />
          </Field>
          {issue && (
            <p role="alert" className="negative">
              {issue}
            </p>
          )}
          <div className="dialog-actions finance-actions">
            <Button
              onClick={() => {
                reset(defaults);
                setIssue("");
              }}
            >
              Reset
            </Button>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? "Saving…"
                : accountSetupRequired
                  ? "Add account to continue"
                  : editing
                    ? "Save changes"
                    : "Add transaction"}
            </Button>
          </div>
        </form>
      </div>
    </FinanceDialog>
  );
}
