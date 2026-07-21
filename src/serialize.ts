import type {
  Artifact,
  Job,
  JobAttempt,
  Tenant,
  Webhook,
} from "./db/schema.js";

export function serializeTenant(row: Tenant) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    maxConcurrency: row.maxConcurrency,
    createdAt: row.createdAt.toISOString(),
  };
}

export function serializeJob(row: Job, attempts?: JobAttempt[]) {
  const base = {
    id: row.id,
    tenantId: row.tenantId,
    status: row.status,
    name: row.name,
    payload: row.payload,
    workerId: row.workerId,
    attemptCount: row.attemptCount,
    maxAttempts: row.maxAttempts,
    failureClass: row.failureClass,
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    exitCode: row.exitCode,
    stdout: row.stdout,
    stderr: row.stderr,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };

  if (attempts) {
    return {
      ...base,
      attempts: attempts.map(serializeAttempt),
    };
  }
  return base;
}

export function serializeAttempt(row: JobAttempt) {
  return {
    id: row.id,
    jobId: row.jobId,
    attemptNumber: row.attemptNumber,
    status: row.status,
    workerId: row.workerId,
    exitCode: row.exitCode,
    stdout: row.stdout,
    stderr: row.stderr,
    failureClass: row.failureClass,
    failureReason: row.failureReason,
    decision: row.decision,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function serializeArtifact(row: Artifact) {
  return {
    id: row.id,
    jobId: row.jobId,
    attemptId: row.attemptId,
    kind: row.kind,
    filename: row.filename,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    downloadPath: `/v1/artifacts/${row.id}/download`,
    createdAt: row.createdAt.toISOString(),
  };
}

export function serializeWebhook(row: Webhook, opts?: { includeSecret?: boolean }) {
  return {
    id: row.id,
    url: row.url,
    events: row.events,
    enabled: row.enabled,
    description: row.description,
    secret: opts?.includeSecret ? row.secret : undefined,
    secretHint: row.secret.slice(0, 12) + "…",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
