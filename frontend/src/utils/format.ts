import { format, parseISO } from "date-fns";

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

const fractionalCurrency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});

export const inr = (paise: number) =>
  (paise % 100 === 0 ? currency : fractionalCurrency).format(paise / 100);
export const monthLabel = (month: string, pattern = "MMMM yyyy") =>
  format(parseISO(month + "-01"), pattern);
export const dayLabel = (day: string) => format(parseISO(day), "dd MMM yyyy");
