import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

/** Job lifecycle. Retries re-enter `queued` until terminal. */
export const jobStatusValues = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export type JobStatus = (typeof jobStatusValues)[number];

/** Failure taxonomy codes (M3). */
export const failureClassValues = [
  "INFRA_BROWSER_CRASH",
  "INFRA_TIMEOUT",
  "INFRA_WORKER",
  "APP_ASSERTION",
  "APP_NAV_TIMEOUT",
  "AUTH_FAILED",
  "TENANT_QUOTA",
  "USER_CANCELLED",
  "UNKNOWN",
] as const;

export type FailureClass = (typeof failureClassValues)[number];

export type RetryPolicy = {
  /** Total attempts including the first (default 3). */
  maxAttempts?: number;
  /** Base backoff in ms before attempt 2 (default 500). */
  backoffMs?: number;
  /** Exponential factor (default 2). */
  backoffFactor?: number;
  /** Cap on delay between attempts (default 30_000). */
  maxBackoffMs?: number;
};

/** Default shape of jobs.payload for workers. */
export type JobPayload = {
  browser?: "chromium" | "firefox" | "webkit";
  /** Path relative to repo root. Default: examples/smoke */
  projectDir?: string;
  /** Shell command override (cwd = projectDir). */
  command?: string;
  /** Wall-clock timeout for one attempt (ms). */
  timeoutMs?: number;
  /** Built-in suite selector when command is omitted. */
  suite?: "smoke" | "flaky" | "expect-fail";
  /** @deprecated prefer suite: "expect-fail" */
  expectFail?: boolean;
  /** How many times the @flaky suite should fail before passing. */
  flakeFails?: number;
  /** Per-job retry overrides. */
  retry?: RetryPolicy;
  [key: string]: unknown;
};

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    payload: jsonb("payload").$type<JobPayload>().notNull().default({}),
    name: text("name"),
    workerId: text("worker_id"),
    /** Attempts finished so far (success or fail). */
    attemptCount: integer("attempt_count").notNull().default(0),
    /** Max attempts from policy at enqueue time (denormalized for listing). */
    maxAttempts: integer("max_attempts").notNull().default(3),
    /** Latest classification (null while never failed an attempt). */
    failureClass: text("failure_class").$type<FailureClass>(),
    /** When status=queued, worker must wait until this time (retry backoff). */
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    exitCode: integer("exit_code"),
    stdout: text("stdout"),
    stderr: text("stderr"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("jobs_status_next_run_idx").on(t.status, t.nextRunAt, t.createdAt),
  ],
);

export const jobAttempts = pgTable(
  "job_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    status: text("status")
      .$type<"running" | "succeeded" | "failed">()
      .notNull(),
    workerId: text("worker_id"),
    exitCode: integer("exit_code"),
    stdout: text("stdout"),
    stderr: text("stderr"),
    failureClass: text("failure_class").$type<FailureClass>(),
    /** Short human reason from the classifier. */
    failureReason: text("failure_reason"),
    /** Policy decision after this attempt. */
    decision: text("decision").$type<
      "succeed" | "retry" | "fail_terminal"
    >(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("job_attempts_job_attempt_uidx").on(t.jobId, t.attemptNumber),
    index("job_attempts_job_id_idx").on(t.jobId),
  ],
);

export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type JobAttempt = typeof jobAttempts.$inferSelect;
