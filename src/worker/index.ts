import { loadWorkerEnv, type WorkerEnv } from "../config.js";
import { sql } from "../db/client.js";
import { claimNextJob, completeJob, failJobInfra, parsePayload } from "./jobs.js";
import { runPlaywrightJob } from "./runner.js";

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function processOne(env: WorkerEnv): Promise<boolean> {
  const job = await claimNextJob(env.WORKER_ID);
  if (!job) return false;

  console.log(
    `[${env.WORKER_ID}] claimed job ${job.id} name=${job.name ?? "-"}`,
  );
  const payload = parsePayload(job.payload);

  try {
    const result = await runPlaywrightJob(payload, env);
    const finished = await completeJob(job.id, {
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      errorMessage: result.timedOut
        ? `timed out after command: ${result.command}`
        : result.exitCode === 0
          ? null
          : `command exited ${result.exitCode}: ${result.command}`,
    });
    console.log(
      `[${env.WORKER_ID}] job ${job.id} → ${finished.status} exit=${result.exitCode}`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[${env.WORKER_ID}] job ${job.id} infra error:`, message);
    await failJobInfra(job.id, message);
  }

  return true;
}

async function main() {
  const env = loadWorkerEnv();
  console.log(
    `playfleet worker starting id=${env.WORKER_ID} poll=${env.POLL_INTERVAL_MS}ms root=${env.WORKSPACE_ROOT}`,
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
