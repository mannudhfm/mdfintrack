import { z } from "zod";

type Method = "get" | "post" | "patch" | "delete";
export function apiDocs() {
  const paths: Record<string, Partial<Record<Method, unknown>>> = {};
  const doc = {
    openapi: "3.1.0",
    info: { title: "MD FinTrack API", version: "1.0.0" },
    paths,
    components: {
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "mdft_session" },
      },
    },
  };
  function add(
    path: string,
    method: Method,
    description: string,
    options: {
      body?: z.ZodType;
      private?: boolean;
      csrf?: boolean;
      idempotent?: boolean;
      status?: number;
      query?: string[];
      contentType?: string;
      binaryUpload?: boolean;
    } = {},
  ) {
    const parameters = [...path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({
      name,
      in: "path",
      required: true,
      schema: { type: "string" },
    }));
    for (const name of options.query ?? [])
      parameters.push({
        name,
        in: "query",
        required: Boolean(options.binaryUpload),
        schema: { type: "string" },
      });
    for (const [enabled, name] of [
      [options.csrf, "X-CSRF-Token"],
      [options.idempotent, "Idempotency-Key"],
      [options.idempotent, "If-Match"],
    ] as const) {
      if (enabled)
        parameters.push({
          name,
          in: "header",
          required: true,
          schema: { type: "string" },
        });
    }
    (paths["/api/v1" + path] ??= {})[method] = {
      summary: description,
      ...(options.private ? { security: [{ session: [] }] } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(options.binaryUpload
        ? {
            requestBody: {
              required: true,
              content: {
                "application/octet-stream": {
                  schema: { type: "string", format: "binary" },
                },
              },
            },
          }
        : options.body
          ? {
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: z.toJSONSchema(options.body, {
                      io: "input",
                      unrepresentable: "any",
                    }),
                  },
                },
              },
            }
          : {}),
      responses: {
        [options.status ?? 200]: {
          description: "Successful operation",
          ...(options.contentType
            ? {
                content: {
                  [options.contentType]: { schema: { type: "string" } },
                },
              }
            : {}),
        },
        "400": {
          description: "Invalid JSON or missing required request headers",
        },
        "401": { description: "Session required or invalid credentials" },
        "403": { description: "Origin or CSRF validation failed" },
        "404": { description: "Workspace resource unavailable" },
        "409": { description: "Conflicting operation or idempotency key" },
        "412": { description: "Stale resource version" },
        ...(options.binaryUpload
          ? {
              "413": { description: "Statement exceeds the upload limit" },
              "415": {
                description: "Unsupported content type or content encoding",
              },
            }
          : {}),
        "422": { description: "Validation or financial rule failure" },
        ...(options.idempotent
          ? { "428": { description: "If-Match required" } }
          : {}),
        "429": { description: "Request limit exceeded" },
      },
    };
  }
  add("/health", "get", "Process liveness");
  add("/ready", "get", "Database readiness");
  return { doc, add };
}
export type ApiDocs = ReturnType<typeof apiDocs>;
