import { useState, type FormEvent } from "react";
import { FinanceDialog } from "@/components/common/finance-ui";
import { Button } from "@/components/ui/button";
import { PdfSourceLink } from "./pdf-source-link";
import type { ExtractionSummary, StatementCorrection } from "./upload-contract";

export function ExtractionCorrection({
  candidate,
  file,
  pending,
  issue,
  cancel,
  save,
}: {
  candidate: ExtractionSummary["rejected"][number];
  file?: File | string;
  pending: boolean;
  issue: string;
  cancel: () => void;
  save: (correction: StatementCorrection) => Promise<boolean>;
}) {
  const raw = candidate.raw;
  const [direction, setDirection] = useState<
    StatementCorrection["direction"] | ""
  >("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!direction || pending) return;
    const fields = new FormData(event.currentTarget);
    if (
      await save({
        row: candidate.row,
        date: String(fields.get("date")),
        description: String(fields.get("description")),
        amount: String(fields.get("amount")),
        direction,
      })
    )
      cancel();
  }

  return (
    <FinanceDialog
      title="Correct statement candidate"
      description={candidate.message}
      onClose={cancel}
    >
      {file && candidate.source && (
        <PdfSourceLink file={file} page={candidate.source.page} />
      )}
      <dl className="finance-facts">
        {Object.entries(raw ?? {})
          .filter(([, value]) => value)
          .map(([field, value]) => (
            <div key={field}>
              <dt>{field}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
      </dl>
      <form className="finance-form" onSubmit={(event) => void submit(event)}>
        {issue && (
          <p className="negative" role="alert">
            {issue}
          </p>
        )}
        <label>
          Posting date
          <input name="date" type="date" required />
        </label>
        <label>
          Description
          <input
            name="description"
            defaultValue={raw?.description?.slice(0, 500)}
            maxLength={500}
            required
          />
        </label>
        <label>
          Amount in rupees
          <input name="amount" inputMode="decimal" maxLength={32} required />
        </label>
        <label>
          Direction
          <select
            required
            value={direction}
            onChange={(event) =>
              setDirection(event.target.value as typeof direction)
            }
          >
            <option value="">Choose the movement</option>
            <option value="debit">Debit</option>
            <option value="credit">Credit</option>
          </select>
        </label>
        <p className="empty-text">
          Compare all fields with the source. Saving updates the review draft.
        </p>
        <div className="dialog-actions">
          <Button type="button" onClick={cancel}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={pending}>
            Validate correction
          </Button>
        </div>
      </form>
    </FinanceDialog>
  );
}
