import type { directions, statementTypes } from "../financial/model.js";
import type { MappingField, PdfSource } from "./upload-contract.js";

export const institutions = [
  "SBI",
  "HDFC Bank",
  "ICICI Bank",
  "Axis Bank",
  "Kotak Mahindra Bank",
  "Other bank",
] as const;
export const fixtures = {
  everyday: "Everyday spending",
  mixed: "Transfers, credits and refunds",
  empty: "Empty statement",
  failure: "Simulated extraction failure",
} as const;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export type StatementSpec = {
  institution: string;
  accountId: string;
  period: string;
  type: (typeof statementTypes)[number];
  fixture: keyof typeof fixtures;
};
export type Direction = (typeof directions)[number];
export type ExtractedRow = {
  rowId: string;
  date: string;
  valueDate?: string;
  description: string;
  merchant: string;
  direction: Direction;
  amount: number;
  runningBalance?: number;
  reference?: string;
  source?: PdfSource;
  raw?: Partial<Record<MappingField, string>>;
  corrected?: boolean;
  warnings?: string[];
};
export type Extraction =
  | { state: "completed"; key: string; name: string; rows: ExtractedRow[] }
  | { state: "empty" | "failed"; message: string };
export interface StatementExtractor {
  extract(spec: StatementSpec, signal: AbortSignal): Promise<Extraction>;
}

type Example = [
  day: string,
  description: string,
  merchant: string,
  direction: Direction,
  amount: number,
  hasReference?: boolean,
];
const bankEveryday: Example[] = [
  ["26", "UPI SWIGGY FOOD DELIVERY", "Swiggy", "debit", 45000],
  ["27", "HP PETROL CARD PURCHASE", "HP Petrol", "debit", 200000],
  ["28", "AIRTEL FIBER BILL PAYMENT", "Airtel Fiber", "debit", 79900],
];
const cardEveryday: Example[] = [
  ["12", "NETFLIX RECURRING PAYMENT", "Netflix", "debit", 64900],
  ["15", "ZOMATO CARD PURCHASE", "Zomato", "debit", 63000],
  ["22", "AMAZON MARKETPLACE", "Amazon", "debit", 119900],
];
const bankMixed: Example[] = [
  ["01", "SALARY CREDIT EMPLOYER", "Salary credit", "credit", 8500000],
  ["03", "OWN ACCOUNT NEFT TRANSFER", "Own account transfer", "debit", 800000],
  ["03", "OWN ACCOUNT NEFT TRANSFER", "Own account transfer", "credit", 800000],
  ["06", "CREDIT CARD REPAYMENT", "Credit card repayment", "debit", 320000],
  ["10", "UPI FROM PERSONAL CONTACT", "Personal UPI", "credit", 150000, false],
  ["14", "AMAZON PURCHASE REFUND", "Amazon refund", "credit", 45000],
  ["18", "PARKING TICKET PAYMENT", "Parking ticket", "debit", 8000, false],
  ["18", "PARKING TICKET PAYMENT", "Parking ticket", "debit", 8000, false],
];
const cardMixed: Example[] = [
  [
    "06",
    "CREDIT CARD REPAYMENT RECEIVED",
    "Credit card repayment",
    "credit",
    320000,
  ],
  ["14", "AMAZON PURCHASE REFUND", "Amazon refund", "credit", 45000],
  ["18", "UNRECOGNIZED CREDIT", "Card credit", "credit", 29900, false],
  ["21", "NETFLIX RECURRING PAYMENT", "Netflix", "debit", 64900],
];

export function validateFileMetadata({
  name,
  size,
}: {
  name: string;
  size: number;
}) {
  if (!/\.(pdf|csv|xlsx)$/i.test(name))
    return "Unsupported format. Choose a demo PDF, CSV, or XLSX file.";
  if (!Number.isSafeInteger(size) || size < 1)
    return "The selected file is empty.";
  if (size > MAX_FILE_BYTES) return "The selected file is larger than 10 MB.";
  return "";
}

export function makeFixture(spec: StatementSpec): Extraction {
  if (spec.fixture === "empty")
    return {
      state: "empty",
      message: "No transactions found in this demo statement.",
    };
  if (spec.fixture === "failure")
    return {
      state: "failed",
      message:
        "The demo extraction was interrupted. Choose a different fixture or retry.",
    };
  const examples =
    spec.type === "bank"
      ? spec.fixture === "everyday"
        ? bankEveryday
        : bankMixed.filter(
            ([, description, , direction]) =>
              !description.startsWith("OWN ACCOUNT") ||
              direction === (spec.accountId === "savings" ? "credit" : "debit"),
          )
      : spec.fixture === "everyday"
        ? cardEveryday
        : cardMixed;
  const source = spec.institution.toLowerCase().replaceAll(" ", "-");
  const key = [source, spec.type, spec.period, spec.fixture].join(":");
  let runningBalance = 9645000;
  return {
    state: "completed",
    key,
    name:
      spec.institution +
      " · " +
      (spec.type === "bank" ? "Bank" : "Card") +
      " demo",
    rows: examples.map(
      ([day, description, merchant, direction, amount, hasReference], i) => {
        const date = spec.period + "-" + day;
        runningBalance += direction === "credit" ? amount : -amount;
        return {
          rowId: "row-" + (i + 1),
          date,
          valueDate: date,
          description,
          merchant,
          direction,
          amount,
          runningBalance: spec.type === "bank" ? runningBalance : undefined,
          reference:
            hasReference === false
              ? undefined
              : description.startsWith("OWN ACCOUNT")
                ? "DEMO-UTR-" + spec.period + "-03"
                : description.startsWith("CREDIT CARD REPAYMENT")
                  ? "DEMO-REPAY-" + spec.period + "-06"
                  : key + ":" + (i + 1),
        };
      },
    ),
  };
}

export const demoExtractor: StatementExtractor = {
  async extract(spec, signal) {
    await new Promise<void>((resolve) => {
      const stop = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", stop);
        resolve();
      }, 550);
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop, { once: true });
    });
    return signal.aborted
      ? { state: "failed", message: "Extraction was cancelled." }
      : makeFixture(spec);
  },
};
