import { eq } from "drizzle-orm";
import { db, sql } from "../db/client.js";
import { jobs, type Job, type JobPayload } from "../db/schema.js";

/**
 * Atomically claim the oldest queued job.
 * Uses FOR UPDATE SKIP LOCKED so multiple workers don't fight.
 */
export async function claimNextJob(workerId: string): Promise<Job | null> {
  const rows = await sql<Job[]>`
    UPDATE jobs
    SET
      status = 'running',
      worker_id = ${workerId},
      started_at = NOW(),
      updated_at = NOW()
    WHERE id = (
      SELECT id
      FROM jobs
      WHERE status = 'queued'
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
      started_at AS "startedAt",
      finished_at AS "finishedAt",
      exit_code AS "exitCode",
      stdout,
      stderr,
      error_message AS "errorMessage",
      created_at AS "createdAt",
      updated_at AS "updatedAt"
  `;

  const row = rows[0];
  return row ?? null;
}

export type JobResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
  errorMessage?: string | null;
};

export async function completeJob(
  jobId: string,
  result: JobResult,
): Promise<Job> {
  const status = result.exitCode === 0 ? "succeeded" : "failed";
  const [row] = await db
    .update(jobs)
    .set({
      status,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      errorMessage: result.errorMessage ?? null,
      finishedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(jobs.id, jobId))
    .returning();

  if (!row) {
    throw new Error(`completeJob: job ${jobId} not found`);
  }
  return row;
}

export async function failJobInfra(
  jobId: string,
  message: string,
  logs?: { stdout?: string; stderr?: string },
): Promise<Job> {
  const [row] = await db
    .update(jobs)
    .set({
      status: "failed",
      exitCode: -1,
      stdout: logs?.stdout ?? null,
      stderr: logs?.stderr ?? null,
      errorMessage: message,
      finishedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(jobs.id, jobId))
    .returning();

  if (!row) {
    throw new Error(`failJobInfra: job ${jobId} not found`);
  }
  return row;
}

export function parsePayload(raw: Job["payload"]): JobPayload {
  return raw ?? {};
}
