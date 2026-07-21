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
  maxAttempts?: number;
  backoffMs?: number;
  backoffFactor?: number;
  maxBackoffMs?: number;
};

export type JobPayload = {
  browser?: "chromium" | "firefox" | "webkit";
  projectDir?: string;
  command?: string;
  timeoutMs?: number;
  suite?: "smoke" | "flaky" | "expect-fail";
  expectFail?: boolean;
  flakeFails?: number;
  retry?: RetryPolicy;
  [key: string]: unknown;
};

export const tenants = pgTable(
  "tenants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** URL-safe unique handle. */
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    /** Max simultaneous running jobs for this tenant. */
    maxConcurrency: integer("max_concurrency").notNull().default(2),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("tenants_slug_uidx").on(t.slug)],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull().default("default"),
    /** First chars of the secret for display (e.g. pfk_live_abcd…). */
    keyPrefix: text("key_prefix").notNull(),
    /** SHA-256 hex of full secret. Never store plaintext. */
    keyHash: text("key_hash").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("api_keys_hash_uidx").on(t.keyHash),
    index("api_keys_tenant_idx").on(t.tenantId),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    payload: jsonb("payload").$type<JobPayload>().notNull().default({}),
    name: text("name"),
    workerId: text("worker_id"),
    attemptCount: integer("attempt_count").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    failureClass: text("failure_class").$type<FailureClass>(),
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
    index("jobs_tenant_status_idx").on(t.tenantId, t.status),
    index("jobs_tenant_created_idx").on(t.tenantId, t.createdAt),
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
    failureReason: text("failure_reason"),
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

export type Tenant = typeof tenants.$inferSelect;
export type ApiKey = typeof apiKeys.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type JobAttempt = typeof jobAttempts.$inferSelect;
