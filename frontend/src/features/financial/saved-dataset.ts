import { migrateV1, migrateV2, restoreDataset } from "./integrity.js";

export const STORAGE_VERSION = 3;
export function migrateSavedDataset(version: unknown, data: unknown) {
  if (version === 1) return migrateV1(data);
  if (version === 2) return migrateV2(data);
  if (version === STORAGE_VERSION) return restoreDataset(data);
  return null;
}
