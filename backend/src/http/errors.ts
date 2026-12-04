import type { ErrorRequestHandler, Response } from "express";
import type { Logger } from "pino";
import { z } from "zod";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export const invalid = (message: string) =>
  new ApiError(422, "VALIDATION", message);
export const missing = () =>
  new ApiError(404, "NOT_FOUND", "Resource not found.");
export const conflict = (message: string) =>
  new ApiError(409, "CONFLICT", message);
export function input<S extends z.ZodType>(
  schema: S,
  value: unknown,
): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw invalid(
      issue?.path.length
        ? "Check " + issue.path.map(String).join(".") + "."
        : "Check the request fields.",
    );
  }
  return parsed.data;
}
export function requestId(res: Response): string {
  return res.locals.requestId as string;
}

const diagnosticDatabaseCodes = new Set([
  "P1001", // Unreachable database
  "P1002", // Database connection timed out
  "P1010", // Database access denied
  "P2021", // Missing table
  "P2022", // Missing column
  "P2024", // Connection pool timed out
  "P2028", // Transaction API error
  "42P01", // Undefined table
  "42703", // Undefined column
  "42501", // Insufficient privilege
  "57014", // Query cancelled
]);

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const details = error as {
      code?: string;
      type?: string;
      cause?: { originalCode?: string };
      meta?: {
        code?: string;
        driverAdapterError?: { cause?: { originalCode?: string } };
      };
    } | null;
    const dbCode =
      details?.meta?.driverAdapterError?.cause?.originalCode ??
      details?.meta?.code ??
      details?.code;
    const known =
      error instanceof ApiError
        ? error
        : details?.type === "entity.too.large"
          ? new ApiError(413, "TOO_LARGE", "Request body is too large.")
          : details?.type === "encoding.unsupported"
            ? new ApiError(
                415,
                "UNSUPPORTED_ENCODING",
                "The request content encoding is unsupported.",
              )
            : details?.type === "entity.parse.failed"
              ? new ApiError(
                  400,
                  "INVALID_JSON",
                  "Request body must contain valid JSON.",
                )
              : dbCode === "57014"
                ? new ApiError(
                    503,
                    "QUERY_TIMEOUT",
                    "The database operation timed out. Try again.",
                  )
                : dbCode &&
                    [
                      "P2002",
                      "P2003",
                      "P2034",
                      "23503",
                      "23505",
                      "23514",
                      "55P03",
                      "40001",
                      "40P01",
                    ].includes(dbCode)
                  ? conflict("The operation conflicts with current records.")
                  : new ApiError(
                      500,
                      "INTERNAL_ERROR",
                      "Unexpected server error.",
                    );
    if (known.status >= 500) {
      const databaseCodes = [
        ...new Set([dbCode, details?.cause?.originalCode, details?.code]),
      ].filter(
        (code) => code !== undefined && diagnosticDatabaseCodes.has(code),
      );
      logger.error(
        { requestId: requestId(res), databaseCodes },
        "Unhandled request error",
      );
    }
    res.status(known.status).json({
      error: {
        code: known.code,
        message: known.message,
        requestId: requestId(res),
      },
    });
  };
}
