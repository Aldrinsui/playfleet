import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  integer,
  uniqueIndex,
  index,
  boolean,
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
  /** Capture Playwright trace zip (default true). */
  collectTrace?: boolean;
  [key: string]: unknown;
};

export const tenants = pgTable(
  "tenants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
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
    keyPrefix: text("key_prefix").notNull(),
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

export const artifacts = pgTable(
  "artifacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    attemptId: uuid("attempt_id").references(() => jobAttempts.id, {
      onDelete: "set null",
    }),
    kind: text("kind")
      .$type<"trace" | "log" | "bundle">()
      .notNull()
      .default("trace"),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull().default("application/zip"),
    /** Relative path under ARTIFACTS_DIR */
    storagePath: text("storage_path").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("artifacts_job_idx").on(t.jobId),
    index("artifacts_tenant_idx").on(t.tenantId),
  ],
);

export const webhooks = pgTable(
  "webhooks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    /** HMAC secret (stored plaintext for signing outbound — rotate via recreate). */
    secret: text("secret").notNull(),
    /** Events to subscribe: job.succeeded, job.failed, job.terminal */
    events: jsonb("events")
      .$type<string[]>()
      .notNull()
      .default(["job.terminal"]),
    enabled: boolean("enabled").notNull().default(true),
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("webhooks_tenant_idx").on(t.tenantId)],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    event: text("event").notNull(),
    statusCode: integer("status_code"),
    success: boolean("success").notNull().default(false),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("webhook_deliveries_webhook_idx").on(t.webhookId)],
);

/** Live browser sessions for agent / CDP connect (M6). */
export const sessionStatusValues = [
  "starting",
  "ready",
  "closing",
  "closed",
  "error",
] as const;

export type SessionStatus = (typeof sessionStatusValues)[number];

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    status: text("status").$type<SessionStatus>().notNull().default("starting"),
    browser: text("browser")
      .$type<"chromium" | "firefox" | "webkit">()
      .notNull()
      .default("chromium"),
    /** Playwright connect() WebSocket endpoint (local host binding). */
    wsEndpoint: text("ws_endpoint"),
    /** Optional human label */
    name: text("name"),
    headless: boolean("headless").notNull().default(true),
    idleTtlMs: integer("idle_ttl_ms").notNull().default(300_000),
    hardTtlMs: integer("hard_ttl_ms").notNull().default(1_800_000),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    idleExpiresAt: timestamp("idle_expires_at", { withTimezone: true }).notNull(),
    hardExpiresAt: timestamp("hard_expires_at", { withTimezone: true }).notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closeReason: text("close_reason"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("sessions_tenant_status_idx").on(t.tenantId, t.status),
    index("sessions_idle_expires_idx").on(t.status, t.idleExpiresAt),
    index("sessions_hard_expires_idx").on(t.status, t.hardExpiresAt),
  ],
);

export type Tenant = typeof tenants.$inferSelect;
export type ApiKey = typeof apiKeys.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type JobAttempt = typeof jobAttempts.$inferSelect;
export type Artifact = typeof artifacts.$inferSelect;
export type Webhook = typeof webhooks.$inferSelect;
export type Session = typeof sessions.$inferSelect;
