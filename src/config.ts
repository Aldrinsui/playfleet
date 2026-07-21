import { z } from "zod";
import { hostname } from "node:os";

const baseSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: z.string().min(1),
});

const apiSchema = baseSchema.extend({
  PORT: z.coerce.number().int().positive().default(8080),
  HOST: z.string().default("0.0.0.0"),
});

const workerSchema = baseSchema.extend({
  WORKER_ID: z.string().min(1).default(`worker-${hostname()}`),
  POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
  DEFAULT_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  /** Absolute or repo-relative path to workspace root (contains examples/). */
  WORKSPACE_ROOT: z.string().min(1).default(process.cwd()),
  /** Max chars stored per stdout/stderr field. */
  LOG_MAX_CHARS: z.coerce.number().int().positive().default(64_000),
});

export type ApiEnv = z.output<typeof apiSchema>;
export type WorkerEnv = z.output<typeof workerSchema>;

export function loadApiEnv(raw: NodeJS.ProcessEnv = process.env): ApiEnv {
  return parseOrThrow(apiSchema, raw, "API");
}

export function loadWorkerEnv(raw: NodeJS.ProcessEnv = process.env): WorkerEnv {
  return parseOrThrow(workerSchema, raw, "worker");
}

/** @deprecated use loadApiEnv */
export function loadEnv(raw: NodeJS.ProcessEnv = process.env): ApiEnv {
  return loadApiEnv(raw);
}

function parseOrThrow<S extends z.ZodTypeAny>(
  schema: S,
  raw: NodeJS.ProcessEnv,
  label: string,
): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid ${label} environment: ${issues}`);
  }
  return parsed.data;
}
