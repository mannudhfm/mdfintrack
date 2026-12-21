import { z } from "zod";

const databaseUrl = z
  .url()
  .refine(
    (value) =>
      URL.canParse(value) &&
      ["postgres:", "postgresql:"].includes(new URL(value).protocol),
  );
const configSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  DATABASE_URL: databaseUrl,
  AUTH_ORIGIN: z
    .url()
    .refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        value === url.origin &&
        (url.protocol === "https:" ||
          (url.protocol === "http:" &&
            ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
      );
    })
    .default("http://127.0.0.1:5000"),
  AUTH_SECRET: z
    .string()
    .regex(/^[\da-f]{64}$/i)
    .optional(),
  STATEMENT_DRAFT_SECRET: z
    .string()
    .regex(/^[\da-f]{64}$/i)
    .optional(),
  TRUST_LOOPBACK_PROXY: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  LOG_LEVEL: z
    .enum(["error", "warn", "info", "debug", "silent"])
    .default("info"),
});

export type Config = z.infer<typeof configSchema>;

export function readConfig(environment: NodeJS.ProcessEnv): Config {
  const parsed = configSchema.safeParse(environment);
  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => issue.path.join("."));
    throw new Error("Invalid environment variables: " + names.join(", "));
  }
  if (
    parsed.data.NODE_ENV === "production" &&
    !parsed.data.AUTH_ORIGIN.startsWith("https://")
  )
    throw new Error("Invalid environment variables: AUTH_ORIGIN");
  return parsed.data;
}
