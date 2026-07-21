import {
  backoffDelayMs,
  classifyFailure,
  isRetryable,
  resolveRetryPolicy,
} from "../classify.js";
import { loadWorkerEnv, type WorkerEnv } from "../config.js";
import { sql } from "../db/client.js";
import { persistRunArtifacts } from "../artifacts.js";
import { dispatchJobWebhooks } from "../webhooks.js";
import {
  beginAttempt,
  claimNextJob,
  failJobInfra,
  finishAttempt,
  parsePayload,
} from "./jobs.js";
import { runPlaywrightJob } from "./runner.js";

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function saveArtifacts(
  env: WorkerEnv,
  job: { id: string; tenantId: string },
  attemptId: string,
  attemptNumber: number,
  result: { outputDir: string; stdout: string; stderr: string },
) {
  try {
    const arts = await persistRunArtifacts({
      artifactsDir: env.ARTIFACTS_DIR,
      tenantId: job.tenantId,
      jobId: job.id,
      attemptId,
      attemptNumber,
      outputDir: result.outputDir,
      stdout: result.stdout,
      stderr: result.stderr,
    });
    if (arts.length) {
      console.log(
        `[${env.WORKER_ID}] stored ${arts.length} artifact(s) for job ${job.id} attempt ${attemptNumber}`,
      );
    }
  } catch (err) {
    console.warn(`[${env.WORKER_ID}] artifact persist failed:`, err);
  }
}

async function processOne(env: WorkerEnv): Promise<boolean> {
  const job = await claimNextJob(env.WORKER_ID);
  if (!job) return false;

  const payload = parsePayload(job.payload);
  const policy = resolveRetryPolicy(payload.retry);
  const effectivePolicy = {
    ...policy,
    maxAttempts: job.maxAttempts || policy.maxAttempts,
  };

  console.log(
    `[${env.WORKER_ID}] claimed job ${job.id} name=${job.name ?? "-"} attempts=${job.attemptCount}/${effectivePolicy.maxAttempts}`,
  );

  let attemptId: string | undefined;
  let attemptNumber = 0;

  try {
    const begun = await beginAttempt(job.id, env.WORKER_ID);
    attemptId = begun.attempt.id;
    attemptNumber = begun.attemptNumber;

    const result = await runPlaywrightJob(payload, env, {
      jobId: job.id,
      attemptNumber,
    });

    await saveArtifacts(env, job, attemptId, attemptNumber, result);

    if (result.exitCode === 0) {
      const finished = await finishAttempt(job.id, attemptId, attemptNumber, {
        exitCode: 0,
        stdout: result.stdout,
        stderr: result.stderr,
        classification: null,
        decision: "succeed",
      });
      console.log(
        `[${env.WORKER_ID}] job ${job.id} → ${finished.status} attempt=${attemptNumber}`,
      );
      void dispatchJobWebhooks(finished);
      return true;
    }

    const classification = classifyFailure({
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut: result.timedOut,
    });

    const retry = isRetryable(
      classification.failureClass,
      effectivePolicy,
      attemptNumber,
    );

    if (retry) {
      const delay = backoffDelayMs(effectivePolicy, attemptNumber);
      const nextRunAt = new Date(Date.now() + delay);
      const finished = await finishAttempt(job.id, attemptId, attemptNumber, {
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        classification,
        decision: "retry",
        nextRunAt,
        errorMessage: `${classification.failureClass}: ${classification.reason} (retry in ${delay}ms)`,
      });
      console.log(
        `[${env.WORKER_ID}] job ${job.id} → retry class=${classification.failureClass} attempt=${attemptNumber} next=${nextRunAt.toISOString()}`,
      );
      void finished;
      return true;
    }

    const finished = await finishAttempt(job.id, attemptId, attemptNumber, {
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      classification,
      decision: "fail_terminal",
      errorMessage: `${classification.failureClass}: ${classification.reason}`,
    });
    console.log(
      `[${env.WORKER_ID}] job ${job.id} → failed class=${classification.failureClass} attempt=${attemptNumber} exit=${result.exitCode}`,
    );
    void dispatchJobWebhooks(finished);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[${env.WORKER_ID}] job ${job.id} infra error:`, message);
    const failed = await failJobInfra(job.id, message, {
      workerId: env.WORKER_ID,
      attemptId,
      attemptNumber: attemptNumber || undefined,
    });
    void dispatchJobWebhooks(failed);
  }

  return true;
}

async function main() {
  const env = loadWorkerEnv();
  console.log(
    `playfleet worker starting id=${env.WORKER_ID} poll=${env.POLL_INTERVAL_MS}ms root=${env.WORKSPACE_ROOT} artifacts=${env.ARTIFACTS_DIR}`,
  );

  await sql`select 1`;
  console.log(`[${env.WORKER_ID}] db ok — waiting for jobs`);

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    console.log(`[${env.WORKER_ID}] shutdown requested`);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (!stopping) {
    try {
      const worked = await processOne(env);
      if (!worked) {
        await sleep(env.POLL_INTERVAL_MS);
      }
    } catch (err) {
      console.error(`[${env.WORKER_ID}] loop error:`, err);
      await sleep(env.POLL_INTERVAL_MS);
    }
  }

  await sql.end({ timeout: 5 });
  console.log(`[${env.WORKER_ID}] bye`);
  process.exit(0);
}

main().catch(async (err) => {
  console.error("Worker failed to start:", err);
  try {
    await sql.end({ timeout: 2 });
  } catch {
    /* ignore */
  }
  process.exit(1);
});
