import { rupeesToPaise } from "../financial/model.js";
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

export const newFinancialId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
