export const MAX_PAISE = 999_999_999_999n;
export const MAX_SAFE_PAISE = BigInt(Number.MAX_SAFE_INTEGER);

/** PostgreSQL SUM(bigint) is numeric. Select its exact text representation. */
export function paiseNumber(value: bigint | string, limit = MAX_PAISE): number {
  if (
    limit < 0n ||
    limit > MAX_SAFE_PAISE ||
    (typeof value === "string" && !/^-?(0|[1-9]\d{0,15})$/.test(value))
  )
    throw new RangeError("Invalid integer paise or bound.");
  const amount = BigInt(value);
  if (amount < -limit || amount > limit)
    throw new RangeError("Amount exceeds the supported paise range.");
  return Number(amount);
}
