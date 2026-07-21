import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db, sql } from "./db/client.js";
import { jobs } from "./db/schema.js";
import { serializeAttempt, serializeJob } from "./serialize.js";
import { resolveRetryPolicy } from "./classify.js";
import { listAttemptsForJob } from "./worker/jobs.js";

const uuidRe =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const createJobBody = z.object({
  name: z.string().min(1).max(200).optional(),
  payload: z
    .object({
      browser: z.enum(["chromium", "firefox", "webkit"]).optional(),
      projectDir: z.string().min(1).max(500).optional(),
      command: z.string().min(1).max(2000).optional(),
      timeoutMs: z.number().int().positive().max(30 * 60_000).optional(),
      suite: z.enum(["smoke", "flaky", "expect-fail"]).optional(),
      expectFail: z.boolean().optional(),
      flakeFails: z.number().int().min(0).max(10).optional(),
      retry: z
        .object({
          maxAttempts: z.number().int().min(1).max(20).optional(),
          backoffMs: z.number().int().min(0).max(300_000).optional(),
          backoffFactor: z.number().positive().max(10).optional(),
          maxBackoffMs: z.number().int().min(0).max(600_000).optional(),
        })
        .optional(),
    })
    .passthrough()
    .default({}),
});

function requireUuid(id: string) {
  if (!uuidRe.test(id)) {
    throw new HTTPException(400, { message: "id must be a UUID" });
  }
}

export function createApp() {
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return err.getResponse();
    }
    if (err instanceof z.ZodError) {
      return c.json(
        {
          error: "validation_error",
          details: err.flatten(),
        },
        400,
      );
    }
    console.error(err);
    return c.json({ error: "internal_error" }, 500);
  });

  app.get("/health", async (c) => {
    const started = Date.now();
    try {
      await sql`select 1`;
      return c.json({
        status: "ok",
        service: "playfleet-api",
        db: "up",
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      console.error("health db check failed", err);
      return c.json(
        {
          status: "degraded",
          service: "playfleet-api",
          db: "down",
          latencyMs: Date.now() - started,
        },
        503,
      );
    }
  });

  app.post("/v1/jobs", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new HTTPException(400, { message: "Invalid JSON body" });
    }

    const input = createJobBody.parse(body ?? {});
    const policy = resolveRetryPolicy(input.payload.retry);

    const [row] = await db
      .insert(jobs)
      .values({
        name: input.name,
        payload: input.payload,
        status: "queued",
        maxAttempts: policy.maxAttempts,
        attemptCount: 0,
      })
      .returning();

    if (!row) {
      throw new HTTPException(500, { message: "Failed to create job" });
    }

    return c.json({ job: serializeJob(row, []) }, 201);
  });

  app.get("/v1/jobs", async (c) => {
    const limitRaw = c.req.query("limit");
    const limit = Math.min(
      Math.max(Number.parseInt(limitRaw ?? "20", 10) || 20, 1),
      100,
    );

    const rows = await db
      .select()
      .from(jobs)
      .orderBy(desc(jobs.createdAt))
      .limit(limit);

    return c.json({ jobs: rows.map((r) => serializeJob(r)) });
  });

  app.get("/v1/jobs/:id", async (c) => {
    const id = c.req.param("id");
    requireUuid(id);

    const [row] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
    if (!row) {
      throw new HTTPException(404, { message: "Job not found" });
    }

    const attempts = await listAttemptsForJob(id);
    return c.json({ job: serializeJob(row, attempts) });
  });

  app.get("/v1/jobs/:id/attempts", async (c) => {
    const id = c.req.param("id");
    requireUuid(id);

    const [row] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
    if (!row) {
      throw new HTTPException(404, { message: "Job not found" });
    }

    const attempts = await listAttemptsForJob(id);
    return c.json({
      jobId: id,
      attempts: attempts.map(serializeAttempt),
    });
  });

  return app;
}
