import { migrateV1, restoreDataset } from "./integrity";
import { createDemoDataset } from "./seed";
import { monthSchema, type Dataset } from "./model";

export const STORAGE_KEY = "mdft-finance";
const VERSION = 2;
type FinanceStorage = Pick<Storage, "getItem" | "setItem">;
export type RestoreResult = {
  data: Dataset;
  month?: string;
  issue?: string;
  blocked?: boolean;
  initialized?: boolean;
};

export function financialRepository(
  storage: () => FinanceStorage = () => localStorage,
) {
  let expected: string | null | undefined;
  return {
    load(): RestoreResult {
      try {
        const value = storage().getItem(STORAGE_KEY);
        expected = value;
        if (value === null) return { data: createDemoDataset() };
        const envelope: unknown = JSON.parse(value);
        if (
          typeof envelope === "object" &&
          envelope !== null &&
          "version" in envelope &&
          (envelope.version === VERSION || envelope.version === 1) &&
          "data" in envelope
        ) {
          const data =
            envelope.version === 1
              ? migrateV1(envelope.data)
              : restoreDataset(envelope.data);
          const selected = monthSchema.safeParse(
            "month" in envelope ? envelope.month : undefined,
          );
          if (data)
            return {
              data,
              month: selected.success ? selected.data : undefined,
              initialized: envelope.version === VERSION,
            };
        }
      } catch {
        return {
          data: createDemoDataset(),
          issue:
            "Saved finance data could not be read. Reset demo data to reinitialize browser storage.",
          blocked: true,
        };
      }
      return {
        data: createDemoDataset(),
        issue:
          "Saved finance data is invalid or uses an unsupported version. Reset demo data to replace it.",
        blocked: true,
      };
    },
    save(data: Dataset, month: string, requireDurable = false) {
      try {
        const adapter = storage();
        if (
          expected !== undefined &&
          adapter.getItem(STORAGE_KEY) !== expected
        ) {
          return requireDurable
            ? "Another tab changed browser data. Refresh to load the saved ledger."
            : "Another tab changed browser data. This tab’s changes are in memory only. Refresh to load the saved ledger.";
        }
        const value = JSON.stringify({ version: VERSION, data, month });
        adapter.setItem(STORAGE_KEY, value);
        expected = value;
        return undefined;
      } catch {
        return requireDurable
          ? "Browser storage could not save this import operation."
          : "Browser storage could not save these changes. They are available for this session only.";
      }
    },
  };
}
export type FinancialRepository = ReturnType<typeof financialRepository>;
