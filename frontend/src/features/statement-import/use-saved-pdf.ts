import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiError, isUncertain } from "@/app/api";
import { financeApi } from "@/app/finance-api";
import type { SavedPdfProgress, SavedPdfSummary } from "./saved-pdf-contract";

type Payload = { progress: SavedPdfProgress; signature: string };
type Pending = Payload & { version: number; requestId: string };
type Queue = {
  acknowledged?: string;
  summary: SavedPdfSummary;
  latest?: Payload;
  retry?: Pending;
  active?: Promise<SavedPdfSummary | undefined>;
};

export function useSavedPdf(
  checkpoint: SavedPdfSummary | undefined,
  progress: SavedPdfProgress | undefined,
) {
  const [save] = financeApi.useSavePdfMutation();
  const current = useRef<Queue | undefined>(undefined);
  const [visible, setVisible] = useState<{
    summary: SavedPdfSummary;
    signature?: string;
    saving?: boolean;
    issue?: string;
  }>();
  const payload = useMemo(
    () =>
      progress ? { progress, signature: JSON.stringify(progress) } : undefined,
    [progress],
  );

  const flush = useCallback(async () => {
    if (!checkpoint) return undefined;
    const queue =
      current.current?.summary.id === checkpoint.id
        ? current.current
        : (current.current = { summary: checkpoint });
    if (payload) queue.latest = payload;
    if (queue.active) return queue.active;
    if (queue.latest?.signature === queue.acknowledged) return queue.summary;
    const run = async () => {
      while (queue.latest && queue.latest.signature !== queue.acknowledged) {
        const pending = queue.retry ?? {
          ...queue.latest,
          version: queue.summary.version,
          requestId: crypto.randomUUID(),
        };
        const { signature, ...request } = pending;
        setVisible({
          summary: queue.summary,
          signature: queue.acknowledged,
          saving: true,
        });
        try {
          queue.summary = await save({
            id: checkpoint.id,
            ...request,
          }).unwrap();
          queue.acknowledged = signature;
          queue.retry = undefined;
        } catch (error) {
          queue.retry = isUncertain(error) ? pending : undefined;
          if (current.current === queue)
            setVisible({
              summary: queue.summary,
              signature: queue.acknowledged,
              issue: apiError(error).message,
            });
          return undefined;
        }
        if (current.current !== queue) return undefined;
      }
      setVisible({ summary: queue.summary, signature: queue.acknowledged });
      return queue.summary;
    };
    queue.active = run();
    try {
      return await queue.active;
    } finally {
      queue.active = undefined;
    }
  }, [checkpoint, payload, save]);

  useEffect(() => {
    if (!checkpoint || !payload) return;
    const timer = window.setTimeout(() => void flush(), 850);
    return () => window.clearTimeout(timer);
  }, [checkpoint, flush, payload]);

  const status = visible?.summary.id === checkpoint?.id ? visible : undefined;
  return {
    flush,
    clear: () => {
      current.current = undefined;
      setVisible(undefined);
    },
    summary: status?.summary ?? checkpoint,
    saving: status?.saving ?? false,
    pending: Boolean(payload && payload.signature !== status?.signature),
    issue: status?.issue,
  };
}
