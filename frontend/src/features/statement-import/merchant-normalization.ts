import { normalize } from "./statement-text.js";

const channels =
  /^(upi|neft|imps|rtgs|pos|atm|ach|nach|card(?: payment)?)\b\s*[-/:* ]*/i;
const embeddedRail =
  /\s+(?=(?:upi|neft|imps|rtgs|pos|atm|ach|nach|card)\s*[-/:])/iu;
const gateways = /^(razorpay|payu|cashfree|billdesk)\s*[*:/|-]+\s*/i;
const reference =
  /\b(?:utr|ref(?:erence)?|rrn|txn(?: id)?)\s*(?:[#:=-]\s*|\s+)([a-z0-9]{6,})$/i;
const positionalReference = /^(?:[0-9]{8,}|[A-Z]{4}[0-9]{8,})$/i;
const qualifiers = /^(?:dr|cr|debit|credit|txn|transaction|purchase|payment)$/i;

export function normalizeMerchant(original: string) {
  const narration = original
    .normalize("NFKC")
    .trim()
    .replace(
      /^(?:by transfer|to transfer|transfer from|transfer to)\s*[-:/ ]+/i,
      "",
    );
  const marker = embeddedRail.exec(narration);
  const heading = marker ? narration.slice(0, marker.index).trim() : "";
  const text = marker ? narration.slice(marker.index).trim() : narration;
  const channel = channels.exec(text);
  const suppliedReference = reference.exec(text);
  const withoutReference = suppliedReference
    ? text.slice(0, suppliedReference.index)
    : text;
  const channelText = withoutReference
    .replace(channels, "")
    .replace(gateways, "");
  const prefixed = channel
    ? /^(?:(?:DR|CR)[-/ ]+)?(\d{8,}|[A-Z]{4,7}\d{8,})[-/ ]+/i.exec(channelText)
    : null;
  const withoutChannel = prefixed
    ? channelText.slice(prefixed[0].length)
    : channelText;
  const segments = withoutChannel
    .split(/\s*[/:*|]+\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  const positioned = channel
    ? segments.find((part) => positionalReference.test(part))
    : undefined;
  const identity = segments.filter(
    (part) =>
      !qualifiers.test(part) && (!channel || !positionalReference.test(part)),
  );
  // Handles may identify a person. Keep the display name but flag the match
  // so the rule engine can avoid inferring a business from a payment address.
  const handle = identity.some((part) => /[\w.-]+@[\w.-]+/u.test(part));
  const counterparty = identity[0];
  const headingKey = normalize(heading);
  const counterpartyKey = normalize(counterparty ?? "");
  const repeatedHeading =
    headingKey &&
    (headingKey === counterpartyKey ||
      (prefixed && counterpartyKey.startsWith(headingKey + " ")));
  // The UPI slash format puts the counterparty before the handle and bank.
  // Require structured separators so plain descriptions keep their full name.
  const upiCounterparty =
    channel?.[1]?.toLowerCase() === "upi" &&
    counterparty &&
    withoutChannel.includes("/") &&
    (handle || positioned || segments.length >= 4) &&
    !counterparty.includes("@");
  const display = (
    repeatedHeading ? [heading] : upiCounterparty ? [counterparty] : identity
  )
    .filter((part) => !/^[\w.-]+@[\w.-]+$/u.test(part))
    .join(" ")
    .replace(/\s+[-–—]{2,}\s+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return {
    name:
      repeatedHeading && display === display.toUpperCase()
        ? display.replace(
            /\b[A-Z][A-Z]{2,}\b/g,
            (word) => word[0]! + word.slice(1).toLowerCase(),
          )
        : display || heading,
    key: normalize(display || heading),
    channel: channel?.[1]?.toUpperCase(),
    reference: suppliedReference?.[1] ?? prefixed?.[1] ?? positioned,
    personalAddress: handle,
  };
}

export function statementMerchant(row: {
  description: string;
  merchant: string;
  sourceMerchant?: string;
}) {
  const label = row.sourceMerchant ?? row.merchant;
  const extracted = normalizeMerchant(row.description || label);
  const projection = row.description.trim().replace(/\s+/gu, " ").slice(0, 80);
  if (!label || normalize(label) === normalize(projection)) return extracted;
  const supplied = normalizeMerchant(label);
  return {
    ...extracted,
    name: supplied.name || extracted.name,
    key: supplied.key || extracted.key,
    personalAddress: extracted.personalAddress || supplied.personalAddress,
  };
}
