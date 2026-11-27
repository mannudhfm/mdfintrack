import { migrateV1, migrateV2, restoreDataset } from "./integrity";
import { createDemoDataset } from "./seed";
import { monthSchema, type Dataset } from "./model";

export const STORAGE_KEY = "mdft-finance";
export const STORAGE_VERSION = 3;
type FinanceStorage = Pick<Storage, "getItem" | "setItem">;
export function migrateSavedDataset(version: unknown, data: unknown) {
  if (version === 1) return migrateV1(data);
  if (version === 2) return migrateV2(data);
  if (version === STORAGE_VERSION) return restoreDataset(data);
  return null;
}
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
          (envelope.version === STORAGE_VERSION ||
            envelope.version === 2 ||
            envelope.version === 1) &&
          "data" in envelope
        ) {
          const data = migrateSavedDataset(envelope.version, envelope.data);
          const selected = monthSchema.safeParse(
            "month" in envelope ? envelope.month : undefined,
          );
          if (data)
            return {
              data,
              month: selected.success ? selected.data : undefined,
              initialized: envelope.version === STORAGE_VERSION,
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
        const value = JSON.stringify({ version: STORAGE_VERSION, data, month });
        adapter.setItem(STORAGE_KEY, value);
        expected = value;
        return undefined;
      } catch {
        return requireDurable
          ? "Browser storage could not save this financial operation."
          : "Browser storage could not save these changes. They are available for this session only.";
      }
    },
  };
}
export type FinancialRepository = ReturnType<typeof financialRepository>;
