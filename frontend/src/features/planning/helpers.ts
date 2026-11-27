import { rupeesToPaise } from "@/features/financial/model";
export const field = (data: FormData, name: string) =>
  String(data.get(name) ?? "").trim();
export const paise = (data: FormData, name: string) =>
  rupeesToPaise(field(data, name));
export const checked = (data: FormData, name: string) => data.has(name);
export function put<T>(rows: T[], record: T, matches: (row: T) => boolean) {
  return rows.some(matches)
    ? rows.map((row) => (matches(row) ? record : row))
    : [...rows, record];
}
export const upsert = <T extends { id: string }>(rows: T[], record: T) =>
  put(rows, record, (row) => row.id === record.id);
