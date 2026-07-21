import { asc, eq, sql as dsql } from "drizzle-orm";
import { db, sql } from "../db/client.js";
import {
  jobAttempts,
  jobs,
  type FailureClass,
  type Job,
  type JobAttempt,
  type JobPayload,
} from "../db/schema.js";
import type { Classification } from "../classify.js";

/**
 * Claim oldest runnable job: status=queued and next_run_at is null or past.
 */
export async function claimNextJob(workerId: string): Promise<Job | null> {
  const rows = await sql`
    UPDATE jobs
    SET
      status = 'running',
      worker_id = ${workerId},
      started_at = COALESCE(started_at, NOW()),
      next_run_at = NULL,
      updated_at = NOW()
    WHERE id = (
      SELECT id
      FROM jobs
      WHERE status = 'queued'
        AND (next_run_at IS NULL OR next_run_at <= NOW())
      ORDER BY created_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING
      id,
      status,
      payload,
      name,
      worker_id AS "workerId",
      attempt_count AS "attemptCount",
      max_attempts AS "maxAttempts",
      failure_class AS "failureClass",
      next_run_at AS "nextRunAt",
      started_at AS "startedAt",
      finished_at AS "finishedAt",
      exit_code AS "exitCode",
      stdout,
      stderr,
      error_message AS "errorMessage",
      created_at AS "createdAt",
      updated_at AS "updatedAt"
  `;

  const row = rows[0] as Job | undefined;
  return row ?? null;
}

export async function beginAttempt(
  jobId: string,
  workerId: string,
): Promise<{ attempt: JobAttempt; attemptNumber: number }> {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error(`beginAttempt: job ${jobId} missing`);

  const attemptNumber = job.attemptCount + 1;
  const [attempt] = await db
    .insert(jobAttempts)
    .values({
      jobId,
      attemptNumber,
      status: "running",
      workerId,
      startedAt: new Date(),
    })
    .returning();

  if (!attempt) throw new Error("beginAttempt: insert failed");
  return { attempt, attemptNumber };
}

export type AttemptOutcome = {
  exitCode: number;
  stdout: string;
  stderr: string;
  classification: Classification | null;
  decision: "succeed" | "retry" | "fail_terminal";
  nextRunAt?: Date | null;
  errorMessage?: string | null;
};

/**
 * Finalize an attempt and update the parent job (terminal or re-queue).
 */
export async function finishAttempt(
  jobId: string,
  attemptId: string,
  attemptNumber: number,
  outcome: AttemptOutcome,
): Promise<Job> {
  const now = new Date();
  const attemptStatus =
    outcome.decision === "succeed" ? "succeeded" : "failed";

  await db
    .update(jobAttempts)
    .set({
      status: attemptStatus,
      exitCode: outcome.exitCode,
      stdout: outcome.stdout,
      stderr: outcome.stderr,
      failureClass: outcome.classification?.failureClass ?? null,
      failureReason: outcome.classification?.reason ?? null,
      decision: outcome.decision,
      finishedAt: now,
    })
    .where(eq(jobAttempts.id, attemptId));

  if (outcome.decision === "succeed") {
    const [row] = await db
      .update(jobs)
      .set({
        status: "succeeded",
        attemptCount: attemptNumber,
        exitCode: outcome.exitCode,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        failureClass: null,
        errorMessage: null,
        nextRunAt: null,
        finishedAt: now,
        updatedAt: now,
      })
      .where(eq(jobs.id, jobId))
      .returning();
    if (!row) throw new Error(`finishAttempt: job ${jobId} missing`);
    return row;
  }

  if (outcome.decision === "retry") {
    const [row] = await db
      .update(jobs)
      .set({
        status: "queued",
        attemptCount: attemptNumber,
        exitCode: outcome.exitCode,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        failureClass: outcome.classification?.failureClass ?? "UNKNOWN",
        errorMessage: outcome.errorMessage ?? outcome.classification?.reason,
        nextRunAt: outcome.nextRunAt ?? now,
        finishedAt: null,
        updatedAt: now,
      })
      .where(eq(jobs.id, jobId))
      .returning();
    if (!row) throw new Error(`finishAttempt: job ${jobId} missing`);
    return row;
  }

  // fail_terminal
  const [row] = await db
    .update(jobs)
    .set({
      status: "failed",
      attemptCount: attemptNumber,
      exitCode: outcome.exitCode,
      stdout: outcome.stdout,
      stderr: outcome.stderr,
      failureClass: outcome.classification?.failureClass ?? "UNKNOWN",
      errorMessage: outcome.errorMessage ?? outcome.classification?.reason,
      nextRunAt: null,
      finishedAt: now,
      updatedAt: now,
    })
    .where(eq(jobs.id, jobId))
    .returning();
  if (!row) throw new Error(`finishAttempt: job ${jobId} missing`);
  return row;
}

export async function failJobInfra(
  jobId: string,
  message: string,
  opts?: {
    workerId?: string;
    attemptId?: string;
    attemptNumber?: number;
    logs?: { stdout?: string; stderr?: string };
  },
): Promise<Job> {
  const classification: Classification = {
    failureClass: "INFRA_WORKER",
    reason: message,
    confidence: 1,
  };

  if (opts?.attemptId && opts.attemptNumber) {
    return finishAttempt(jobId, opts.attemptId, opts.attemptNumber, {
      exitCode: -1,
      stdout: opts.logs?.stdout ?? "",
      stderr: opts.logs?.stderr ?? message,
      classification,
      decision: "fail_terminal",
      errorMessage: message,
    });
  }

  const now = new Date();
  const [row] = await db
    .update(jobs)
    .set({
      status: "failed",
      exitCode: -1,
      stdout: opts?.logs?.stdout ?? null,
      stderr: opts?.logs?.stderr ?? null,
      failureClass: "INFRA_WORKER" satisfies FailureClass,
      errorMessage: message,
      finishedAt: now,
      updatedAt: now,
      nextRunAt: null,
    })
    .where(eq(jobs.id, jobId))
    .returning();

  if (!row) throw new Error(`failJobInfra: job ${jobId} not found`);
  return row;
}

export async function listAttemptsForJob(jobId: string): Promise<JobAttempt[]> {
  return db
    .select()
    .from(jobAttempts)
    .where(eq(jobAttempts.jobId, jobId))
    .orderBy(asc(jobAttempts.attemptNumber));
}

export function parsePayload(raw: Job["payload"]): JobPayload {
  return raw ?? {};
}

/** Used only if we need raw count bump without attempts (shouldn't). */
export async function bumpAttemptCount(jobId: string): Promise<void> {
  await db
    .update(jobs)
    .set({
      attemptCount: dsql`${jobs.attemptCount} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(jobs.id, jobId));
}
