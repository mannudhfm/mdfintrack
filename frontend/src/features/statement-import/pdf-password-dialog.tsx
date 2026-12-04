import { useRef, useState } from "react";
import { FinanceDialog } from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";

export function PdfPasswordDialog({
  incorrect,
  attemptsLeft,
  pending,
  issue,
  cancel,
  unlock,
}: {
  incorrect: boolean;
  attemptsLeft: number;
  pending: boolean;
  issue: string;
  cancel: () => void;
  unlock: (password: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [visible, setVisible] = useState(false);
  return (
    <FinanceDialog
      title="Unlock statement PDF"
      description="Enter the PDF password provided for this statement."
      onClose={cancel}
    >
      <form
        className="finance-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || !input.current) return;
          const password = input.current.value;
          input.current.value = "";
          setVisible(false);
          unlock(password);
        }}
      >
        <label htmlFor="statement-pdf-password">PDF password</label>
        <input
          ref={input}
          id="statement-pdf-password"
          type={visible ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="off"
          required
          maxLength={256}
          disabled={pending}
        />
        <Button
          type="button"
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
          disabled={pending}
        >
          {visible ? "Hide password" : "Show password"}
        </Button>
        {incorrect && (
          <p className="negative" role="alert">
            Incorrect PDF password. {attemptsLeft}{" "}
            {attemptsLeft === 1 ? "attempt" : "attempts"} left.
          </p>
        )}
        {issue && (
          <p className="negative" role="alert">
            {issue}
          </p>
        )}
        <div className="finance-actions">
          <Button type="button" onClick={cancel}>
            Cancel extraction
          </Button>
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? "Unlocking…" : "Unlock PDF"}
          </Button>
        </div>
      </form>
    </FinanceDialog>
  );
}
