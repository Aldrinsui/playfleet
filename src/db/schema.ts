import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  integer,
} from "drizzle-orm/pg-core";

/** Job lifecycle. Worker (M2) advances beyond queued. */
export const jobStatusValues = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export type JobStatus = (typeof jobStatusValues)[number];

/** Default shape of jobs.payload for M2 workers. */
export type JobPayload = {
  /** Which browser binary Playwright should use. */
  browser?: "chromium" | "firefox" | "webkit";
  /**
   * Path relative to repo root of a Playwright project.
   * Default: examples/smoke
   */
  projectDir?: string;
  /**
   * Optional shell command override (relative cwd = projectDir).
   * Default: npx playwright test
   */
  command?: string;
  /** Wall-clock timeout for the child process (ms). */
  timeoutMs?: number;
  /** Force a failing run (demo / negative path). */
  expectFail?: boolean;
  [key: string]: unknown;
};

export const jobs = pgTable("jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  status: text("status").$type<JobStatus>().notNull().default("queued"),
  /** Caller-supplied work description (script path, browser, timeout, …). */
  payload: jsonb("payload").$type<JobPayload>().notNull().default({}),
  /** Optional human label for dashboards / curl demos. */
  name: text("name"),
  /** Worker instance that claimed the job. */
  workerId: text("worker_id"),
  /** Set when a worker claims the job (M2). */
  startedAt: timestamp("started_at", { withTimezone: true }),
  /** Terminal timestamp. */
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  /** Last exit code from a worker attempt (M2). */
  exitCode: integer("exit_code"),
  /** Captured stdout (truncated). */
  stdout: text("stdout"),
  /** Captured stderr (truncated). */
  stderr: text("stderr"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
