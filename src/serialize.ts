import type { Job } from "./db/schema.js";

export function serializeJob(row: Job) {
  return {
    id: row.id,
    status: row.status,
    name: row.name,
    payload: row.payload,
    workerId: row.workerId,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    exitCode: row.exitCode,
    stdout: row.stdout,
    stderr: row.stderr,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
