import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  integer,
} from "drizzle-orm/pg-core";

/** Job lifecycle for M1. Worker (M2) advances beyond queued. */
export const jobStatusValues = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export type JobStatus = (typeof jobStatusValues)[number];

export const jobs = pgTable("jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  status: text("status").$type<JobStatus>().notNull().default("queued"),
  /** Caller-supplied work description (script path, browser, timeout, …). */
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  /** Optional human label for dashboards / curl demos. */
  name: text("name"),
  /** Set when a worker claims the job (M2). */
  startedAt: timestamp("started_at", { withTimezone: true }),
  /** Terminal timestamp. */
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  /** Last exit code from a worker attempt (M2). */
  exitCode: integer("exit_code"),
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
