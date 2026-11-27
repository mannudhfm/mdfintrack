import { expect, it } from "vitest";
import { createDemoDataset } from "@/features/financial/seed";
import {
  indexById,
  summarizeAccount,
  summarizeLedger,
} from "@/features/financial/calculations";
import type { Dataset } from "@/features/financial/model";
import {
  loanOutstanding,
  trackedWorth,
} from "@/features/financial/planning-calculations";
import {
  recordLoanPayment,
  reverseLoanPayment,
  saveLoan,
} from "./loan-commands";

const success = (result: string | { data: Dataset }) => {
  if (typeof result === "string") throw Error(result);
  return result.data;
};
const summary = (data: Dataset) =>
  summarizeLedger(data.transactions, indexById(data.transactions));
it("posts one EMI atomically as cash principal plus expense interest and reverses safely", () => {
  const data = createDemoDataset(),
    loan = data.planning.loans[0],
    account = data.accounts.find(({ id }) => id === "salary")!;
  const input = {
    loanId: loan.id,
    kind: "EMI" as const,
    due: "2026-12-10",
    date: "2026-12-10",
    accountId: account.id,
    principal: 1500000,
    interest: 500000,
    fee: 0,
    notes: "",
  };
  const after = success(recordLoanPayment(data, input));
  expect(after.transactions).toHaveLength(data.transactions.length + 2);
  expect(
    summarizeAccount(account, after.transactions).position -
      summarizeAccount(account, data.transactions).position,
  ).toBe(-2000000);
  expect(loanOutstanding(after, loan)).toBe(21000000);
  expect(summary(after).expenses - summary(data).expenses).toBe(500000);
  expect(summary(after).income).toBe(summary(data).income);
  expect(typeof recordLoanPayment(after, input)).toBe("string");
  const reversed = success(
    reverseLoanPayment(after, after.planning.loanPayments[0]),
  );
  expect(reversed.transactions).toEqual(data.transactions);
});
it("posts a disbursement without income and a principal-only prepayment without expense", () => {
  const data = createDemoDataset(),
    loan = {
      ...data.planning.loans[0],
      id: "new-loan",
      liabilityId: "new-liability",
      start: "2026-11-01",
      principal: 10000000,
    };
  const opened = success(saveLoan(data, loan, 0, "2026-11-01"));
  const base = {
    loanId: loan.id,
    date: "2026-12-01",
    accountId: "salary",
    interest: 0,
    fee: 0,
    notes: "",
  };
  const drawn = success(
    recordLoanPayment(opened, {
      ...base,
      kind: "Disbursement",
      principal: 10000000,
    }),
  );
  expect(loanOutstanding(drawn, loan)).toBe(10000000);
  expect(trackedWorth(drawn).net).toBe(trackedWorth(opened).net);
  expect(summary(drawn)).toEqual(summary(opened));
  const prepaid = success(
    recordLoanPayment(drawn, {
      ...base,
      date: "2026-12-02",
      kind: "Prepayment",
      principal: 5000000,
    }),
  );
  expect(loanOutstanding(prepaid, loan)).toBe(5000000);
  expect(summary(prepaid)).toEqual(summary(drawn));
});
it("splits an existing debit in place and restores it when reversed", () => {
  const data = createDemoDataset(),
    loan = data.planning.loans[0];
  const old = data.transactions.find(
    (row) =>
      row.type === "expense" &&
      row.accountId === "salary" &&
      row.date >= "2026-11-01" &&
      !row.eventId &&
      !data.transactions.some(
        (refund) =>
          refund.type === "refund" && refund.originalTransactionId === row.id,
      ),
  )!;
  const principal = old.amountInPaise - 100,
    account = data.accounts.find(({ id }) => id === old.accountId)!;
  const after = success(
    recordLoanPayment(data, {
      loanId: loan.id,
      kind: "EMI",
      due: "2026-12-10",
      date: old.date,
      accountId: old.accountId,
      principal,
      interest: 100,
      fee: 0,
      notes: "",
      match: old.id,
    }),
  );
  expect(summarizeAccount(account, after.transactions).position).toBe(
    summarizeAccount(account, data.transactions).position,
  );
  expect(summary(after).expenses).toBe(summary(data).expenses - principal);
  const reversed = success(
    reverseLoanPayment(after, after.planning.loanPayments[0]),
  );
  expect(
    reversed.transactions.find(({ id }) => id === old.id)?.amountInPaise,
  ).toBe(old.amountInPaise);
  expect(summary(reversed)).toEqual(summary(data));
});
