import type { Account } from "../financial/model.js";
import type { PdfLayout } from "./upload-contract.js";

const banks = [
  ["ICICI", /\bicici\b/i],
  ["SBI", /\b(?:sbi|state bank of india)\b/i],
  ["HDFC", /\bhdfc\b/i],
  ["Axis", /\baxis\b/i],
  ["Kotak", /\bkotak\b/i],
  ["IDFC FIRST", /\bidfc(?: first)?\b/i],
  ["Federal Bank", /\bfederal(?: bank)?\b/i],
] as const;

export function statementAccountLabel({
  name,
  lastFour,
}: Pick<Account, "name" | "lastFour">) {
  return lastFour ? name + " (ending " + lastFour + ")" : name;
}

export function destinationMismatch(
  pdf: PdfLayout,
  account: Pick<Account, "institution" | "lastFour" | "name">,
) {
  const identify = (name: string) =>
    banks.find(([, pattern]) => pattern.test(name))?.[0];
  const bank = pdf.institutionHint && identify(pdf.institutionHint);
  const destinationBank = identify(account.institution || account.name);
  const reasons: string[] = [];
  if (bank && destinationBank && bank !== destinationBank)
    reasons.push(
      `The PDF identifies ${bank} and the destination is ${destinationBank}.`,
    );
  if (
    pdf.accountLastFour &&
    /^\d{4}$/u.test(account.lastFour) &&
    pdf.accountLastFour !== account.lastFour
  )
    reasons.push(
      `The PDF account ends in ${pdf.accountLastFour} and the destination ends in ${account.lastFour}.`,
    );
  return reasons.join(" ");
}
