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
const currencyCode = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  currencyDisplay: "code",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
let showCode = false;
let datePattern = "dd MMM yyyy";
export function configureFinancialDisplay(preferences: {
  currency: "Symbol" | "Code";
  dateFormat: "DD MMM YYYY" | "DD/MM/YYYY" | "YYYY-MM-DD";
}) {
  showCode = preferences.currency === "Code";
  datePattern = {
    "DD MMM YYYY": "dd MMM yyyy",
    "DD/MM/YYYY": "dd/MM/yyyy",
    "YYYY-MM-DD": "yyyy-MM-dd",
  }[preferences.dateFormat];
}

export const inr = (paise: number) =>
  (showCode
    ? currencyCode
    : paise % 100 === 0
      ? currency
      : fractionalCurrency
  ).format(paise / 100);
export const monthLabel = (month: string, pattern = "MMMM yyyy") =>
  format(parseISO(month + "-01"), pattern);
export const dayLabel = (day: string) => format(parseISO(day), datePattern);
