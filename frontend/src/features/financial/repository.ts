import { restoreDataset } from "./integrity";
import { createDemoDataset } from "./seed";
import { monthSchema, type Dataset } from "./model";

export const STORAGE_KEY = "mdft-finance";
const VERSION = 1;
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
          envelope.version === VERSION &&
          "data" in envelope
        ) {
          const data = restoreDataset(envelope.data);
          const selected = monthSchema.safeParse(
            "month" in envelope ? envelope.month : undefined,
          );
          if (data)
            return {
              data,
              month: selected.success ? selected.data : undefined,
              initialized: true,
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
    save(data: Dataset, month: string) {
      try {
        const adapter = storage();
        if (
          expected !== undefined &&
          adapter.getItem(STORAGE_KEY) !== expected
        ) {
          return "Another tab changed browser data. This tab’s changes are in memory only. Refresh to load the saved ledger.";
        }
        const value = JSON.stringify({ version: VERSION, data, month });
        adapter.setItem(STORAGE_KEY, value);
        expected = value;
        return undefined;
      } catch {
        return "Browser storage could not save these changes. They are available for this session only.";
      }
    },
  };
}
export type FinancialRepository = ReturnType<typeof financialRepository>;
