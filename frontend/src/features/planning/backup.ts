import { z } from "zod";
import { dateSchema, monthSchema, type Dataset } from "../financial/model.js";
import {
  migrateSavedDataset,
  STORAGE_VERSION,
} from "../financial/saved-dataset.js";

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const sourceId = z.string().min(1).max(160);
export const receiptSourceSchema = z.strictObject({
  id: sourceId,
  batchId: sourceId,
  sourceRow: sourceId,
  reference: sourceId.optional(),
  description: z.string().max(500),
  direction: z.enum(["credit", "debit"]),
  originalDate: dateSchema.optional(),
});
export type ReceiptSource = z.infer<typeof receiptSourceSchema>;
export const backupSchema = z
  .strictObject({
    format: z.literal("MD FinTrack backup").optional(),
    version: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    appVersion: z.string().max(40).optional(),
    exportedAt: z.iso.datetime().optional(),
    month: monthSchema.optional(),
    data: z.unknown(),
    receiptSources: z.array(receiptSourceSchema).optional(),
  })
  .superRefine((value, context) => {
    if (
      value.format &&
      (!value.exportedAt || !value.appVersion || !value.month)
    )
      context.addIssue({ code: "custom", message: "Missing backup metadata" });
  });
export function writeBackup(
  data: Dataset,
  month: string,
  version: string,
  now = new Date(),
) {
  return JSON.stringify({
    format: "MD FinTrack backup",
    version: STORAGE_VERSION,
    appVersion: version,
    exportedAt: now.toISOString(),
    month,
    data,
  });
}
export function readBackup(raw: string) {
  if (new TextEncoder().encode(raw).byteLength > MAX_BACKUP_BYTES)
    throw Error("Choose a backup up to 10 MiB.");
  let value: unknown;
  try {
    value = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("This file is not valid JSON.");
  }
  return parseBackup(value);
}

export function parseBackup(value: unknown) {
  const parsed = backupSchema.safeParse(value);
  if (!parsed.success)
    throw Error("This backup has an unsupported version or invalid metadata.");
  const data = migrateSavedDataset(parsed.data.version, parsed.data.data);
  if (!data)
    throw Error(
      "This backup contains invalid financial records or relationships.",
    );
  return { ...parsed.data, data };
}
