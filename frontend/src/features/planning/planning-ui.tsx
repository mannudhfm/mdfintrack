import { useRef, useState, type FormEvent, type ReactNode } from "react";
import type { SaveResult } from "@/app/financial-actions";
import { useWorkspaceData } from "@/app/workspace-context";
import { useAppDispatch, useAppSelector, selectMonth } from "@/app/store";
import { FinanceDialog } from "@/components/common/finance-ui";
import { MonthPicker } from "@/components/common/month-picker";
import { Button } from "@/components/ui/button";
import { offsetPeriod } from "@/features/financial/calculations";
import { monthSchema } from "@/features/financial/model";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function PlanningForm({
  title,
  description,
  onClose,
  onSave,
  children,
  label = "Save",
}: {
  title: string;
  description: string;
  onClose: () => void;
  onSave: (values: FormData, revision?: number) => SaveResult;
  children?: ReactNode;
  label?: string;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const revision = useRef(useWorkspaceData()?.revision);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const saving = onSave(new FormData(event.currentTarget), revision.current);
    const asynchronous = saving instanceof Promise;
    if (asynchronous) {
      inFlight.current = true;
      setPending(true);
    }
    try {
      const issue = asynchronous ? await saving : saving;
      if (issue) setError(issue);
      else onClose();
    } finally {
      if (asynchronous) {
        inFlight.current = false;
        setPending(false);
      }
    }
  }
  return (
    <FinanceDialog
      title={title}
      description={description}
      onClose={() => {
        if (!inFlight.current) onClose();
      }}
    >
      <form className="finance-form" onSubmit={submit}>
        {children}
        {error && (
          <p role="alert" className="negative">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={pending}>
            {pending ? "Saving…" : label}
          </Button>
        </div>
      </form>
    </FinanceDialog>
  );
}

export function PlanningMonth() {
  const month = useAppSelector((state) => state.workspace.month),
    dispatch = useAppDispatch();
  const previous = offsetPeriod(month, -1),
    next = offsetPeriod(month, 1);
  return (
    <div className="finance-inline finance-period-actions">
      <Button
        className="icon-button"
        aria-label="Previous month"
        disabled={!monthSchema.safeParse(previous).success}
        onClick={() => dispatch(selectMonth(previous))}
      >
        <ChevronLeft size={17} />
      </Button>
      <MonthPicker label="Selected month" calendar />
      <Button
        className="icon-button"
        aria-label="Next month"
        disabled={!monthSchema.safeParse(next).success}
        onClick={() => dispatch(selectMonth(next))}
      >
        <ChevronRight size={17} />
      </Button>
    </div>
  );
}
