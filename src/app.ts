import { readFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { stream } from "hono/streaming";
import { z } from "zod";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { db, sql } from "./db/client.js";
import { apiKeys, artifacts, jobs, tenants, webhooks } from "./db/schema.js";
import {
  serializeArtifact,
  serializeAttempt,
  serializeJob,
  serializeTenant,
  serializeWebhook,
} from "./serialize.js";
import { resolveRetryPolicy } from "./classify.js";
import { listAttemptsForJob } from "./worker/jobs.js";
import {
  authenticateApiKey,
  extractBearerOrApiKey,
  mintApiKeySecret,
  slugify,
  type AuthContext,
} from "./auth.js";
import { loadApiEnv } from "./config.js";
import {
  listArtifactsForJob,
  resolveArtifactAbsolute,
} from "./artifacts.js";
import {
  listWebhookDeliveries,
  listWebhooks,
  mintWebhookSecret,
} from "./webhooks.js";
import {
  closeSession,
  countActiveSessions,
  createAndStartSession,
  getSession,
  listSessions,
  serializeSession,
  touchSession,
} from "./sessions.js";

type Variables = {
  auth: AuthContext;
};

const uuidRe =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const createTenantBody = z.object({
  name: z.string().min(1).max(120),
  slug: z
    .string()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),
  maxConcurrency: z.number().int().min(1).max(100).optional(),
});

const createApiKeyBody = z.object({
  name: z.string().min(1).max(80).default("default"),
});

const createWebhookBody = z.object({
  url: z.string().url().max(2000),
  events: z
    .array(z.enum(["job.succeeded", "job.failed", "job.terminal"]))
    .min(1)
    .default(["job.terminal"]),
  description: z.string().max(200).optional(),
  enabled: z.boolean().optional(),
});

const createSessionBody = z.object({
  name: z.string().min(1).max(120).optional(),
  browser: z.enum(["chromium", "firefox", "webkit"]).optional(),
  headless: z.boolean().optional(),
  /** Idle TTL — closed if no keepalive (default 5m). */
  idleTtlMs: z.number().int().min(30_000).max(3_600_000).optional(),
  /** Hard TTL — max lifetime regardless of activity (default 30m). */
  hardTtlMs: z.number().int().min(60_000).max(7_200_000).optional(),
});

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
      collectTrace: z.boolean().optional(),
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

async function parseJson(c: { req: { json: () => Promise<unknown> } }) {
  try {
    return await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "Invalid JSON body" });
  }
}

const publicDir = join(process.cwd(), "public");

export function createApp() {
  const app = new Hono<{ Variables: Variables }>();
  // Lazy env read so import doesn't require DATABASE_URL for tests
  const getEnv = () => loadApiEnv();

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      const res = err.getResponse();
      // Prefer JSON body when message set
      if (err.message && err.status !== 500) {
        return c.json(
          { error: err.message, status: err.status },
          err.status as 400,
        );
      }
      return res;
    }
    if (err instanceof z.ZodError) {
      return c.json(
        { error: "validation_error", details: err.flatten() },
        400,
      );
    }
    console.error(err);
    return c.json({ error: "internal_error" }, 500);
  });

  // —— Public ——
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

  app.get("/", async (c) => {
    try {
      const html = await readFile(join(publicDir, "index.html"), "utf8");
      return c.html(html);
    } catch {
      return c.text("playfleet — see /health and README", 200);
    }
  });

  app.get("/dashboard", async (c) => {
    try {
      const html = await readFile(join(publicDir, "dashboard.html"), "utf8");
      return c.html(html);
    } catch {
      return c.text("Dashboard missing", 404);
    }
  });

  /**
   * Bootstrap a tenant + first API key.
   * Protected by BOOTSTRAP_SECRET header in production; open in development
   * when BOOTSTRAP_SECRET is unset.
   */
  app.post("/v1/tenants", async (c) => {
    assertBootstrapAllowed(c.req.header("x-bootstrap-secret"), getEnv());
    const input = createTenantBody.parse(await parseJson(c));
    const slug = input.slug ?? slugify(input.name);

    const existing = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, slug))
      .limit(1);
    if (existing[0]) {
      throw new HTTPException(409, { message: "slug already taken" });
    }

    const minted = mintApiKeySecret();

    const tenant = await db.transaction(async (tx) => {
      const [t] = await tx
        .insert(tenants)
        .values({
          name: input.name,
          slug,
          maxConcurrency: input.maxConcurrency ?? 2,
        })
        .returning();
      if (!t) throw new Error("tenant insert failed");

      await tx.insert(apiKeys).values({
        tenantId: t.id,
        name: "default",
        keyPrefix: minted.keyPrefix,
        keyHash: minted.keyHash,
      });
      return t;
    });

    return c.json(
      {
        tenant: serializeTenant(tenant),
        apiKey: {
          name: "default",
          prefix: minted.keyPrefix,
          /** Shown once — store it. */
          secret: minted.secret,
        },
      },
      201,
    );
  });

  // —— Auth middleware for /v1/* except tenants bootstrap ——
  app.use("/v1/*", async (c, next) => {
    if (c.req.method === "POST" && c.req.path === "/v1/tenants") {
      return next();
    }

    const secret = extractBearerOrApiKey(
      c.req.header("authorization"),
      c.req.header("x-api-key"),
    );
    if (!secret) {
      throw new HTTPException(401, {
        message: "Missing API key (Authorization: Bearer pfk_live_… or X-API-Key)",
      });
    }
    const auth = await authenticateApiKey(secret);
    if (!auth) {
      throw new HTTPException(401, { message: "Invalid or revoked API key" });
    }
    c.set("auth", auth);
    return next();
  });

  app.get("/v1/me", async (c) => {
    const auth = c.get("auth");
    const [running] = await db
      .select({ n: count() })
      .from(jobs)
      .where(
        and(eq(jobs.tenantId, auth.tenant.id), eq(jobs.status, "running")),
      );
    const [queued] = await db
      .select({ n: count() })
      .from(jobs)
      .where(and(eq(jobs.tenantId, auth.tenant.id), eq(jobs.status, "queued")));

    return c.json({
      tenant: serializeTenant(auth.tenant),
      apiKey: { id: auth.apiKeyId, name: auth.apiKeyName },
      usage: {
        running: Number(running?.n ?? 0),
        queued: Number(queued?.n ?? 0),
        maxConcurrency: auth.tenant.maxConcurrency,
      },
    });
  });

  app.post("/v1/api-keys", async (c) => {
    const auth = c.get("auth");
    const input = createApiKeyBody.parse(await parseJson(c));
    const minted = mintApiKeySecret();
    const [row] = await db
      .insert(apiKeys)
      .values({
        tenantId: auth.tenant.id,
        name: input.name,
        keyPrefix: minted.keyPrefix,
        keyHash: minted.keyHash,
      })
      .returning();

    if (!row) throw new HTTPException(500, { message: "Failed to create key" });

    return c.json(
      {
        apiKey: {
          id: row.id,
          name: row.name,
          prefix: minted.keyPrefix,
          secret: minted.secret,
          createdAt: row.createdAt.toISOString(),
        },
      },
      201,
    );
  });

  app.post("/v1/jobs", async (c) => {
    const auth = c.get("auth");
    const input = createJobBody.parse(await parseJson(c));
    const policy = resolveRetryPolicy(input.payload.retry);

    // Soft quota: reject enqueue when queued+running already at a hard cap
    // (maxConcurrency * 10) so a runaway client can't fill the table forever.
    const hardCap = auth.tenant.maxConcurrency * 10;
    const [inflight] = await db
      .select({ n: count() })
      .from(jobs)
      .where(
        and(
          eq(jobs.tenantId, auth.tenant.id),
          inArray(jobs.status, ["queued", "running"]),
        ),
      );
    if (Number(inflight?.n ?? 0) >= hardCap) {
      throw new HTTPException(429, {
        message: "TENANT_QUOTA: too many in-flight jobs for this tenant",
      });
    }

    const [row] = await db
      .insert(jobs)
      .values({
        tenantId: auth.tenant.id,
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
    const auth = c.get("auth");
    const limitRaw = c.req.query("limit");
    const limit = Math.min(
      Math.max(Number.parseInt(limitRaw ?? "20", 10) || 20, 1),
      100,
    );

    const rows = await db
      .select()
      .from(jobs)
      .where(eq(jobs.tenantId, auth.tenant.id))
      .orderBy(desc(jobs.createdAt))
      .limit(limit);

    return c.json({ jobs: rows.map((r) => serializeJob(r)) });
  });

  app.get("/v1/jobs/:id", async (c) => {
    const auth = c.get("auth");
    const id = c.req.param("id");
    requireUuid(id);

    const [row] = await db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, id), eq(jobs.tenantId, auth.tenant.id)))
      .limit(1);
    if (!row) {
      // Same message whether missing or other-tenant (no existence leak).
      throw new HTTPException(404, { message: "Job not found" });
    }

    const attempts = await listAttemptsForJob(id);
    const arts = await listArtifactsForJob(id);
    return c.json({
      job: {
        ...serializeJob(row, attempts),
        artifacts: arts.map(serializeArtifact),
      },
    });
  });

  app.get("/v1/jobs/:id/attempts", async (c) => {
    const auth = c.get("auth");
    const id = c.req.param("id");
    requireUuid(id);

    const [row] = await db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, id), eq(jobs.tenantId, auth.tenant.id)))
      .limit(1);
    if (!row) {
      throw new HTTPException(404, { message: "Job not found" });
    }

    const attempts = await listAttemptsForJob(id);
    return c.json({
      jobId: id,
      attempts: attempts.map(serializeAttempt),
    });
  });

  app.get("/v1/jobs/:id/artifacts", async (c) => {
    const auth = c.get("auth");
    const id = c.req.param("id");
    requireUuid(id);
    const [row] = await db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, id), eq(jobs.tenantId, auth.tenant.id)))
      .limit(1);
    if (!row) throw new HTTPException(404, { message: "Job not found" });
    const arts = await listArtifactsForJob(id);
    return c.json({ jobId: id, artifacts: arts.map(serializeArtifact) });
  });

  app.get("/v1/artifacts/:id/download", async (c) => {
    const auth = c.get("auth");
    const id = c.req.param("id");
    requireUuid(id);
    const [row] = await db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.id, id), eq(artifacts.tenantId, auth.tenant.id)))
      .limit(1);
    if (!row) throw new HTTPException(404, { message: "Artifact not found" });

    const env = getEnv();
    let abs: string;
    try {
      abs = resolveArtifactAbsolute(env.ARTIFACTS_DIR, row.storagePath);
    } catch {
      throw new HTTPException(404, { message: "Artifact missing on disk" });
    }

    c.header("content-type", row.contentType);
    c.header(
      "content-disposition",
      `attachment; filename="${row.filename.replace(/"/g, "")}"`,
    );
    return stream(c, async (s) => {
      const rs = createReadStream(abs);
      for await (const chunk of rs) {
        await s.write(chunk as Uint8Array);
      }
    });
  });

  app.get("/v1/webhooks", async (c) => {
    const auth = c.get("auth");
    const rows = await listWebhooks(auth.tenant.id);
    return c.json({ webhooks: rows.map((w) => serializeWebhook(w)) });
  });
  app.get("/v1/webhooks/:id/deliveries", async (c) => {
  const auth = c.get("auth");
  const id = c.req.param("id");
  requireUuid(id);

  const rawLimit = c.req.query("limit");
  const limit = rawLimit === undefined ? 50 : Number(rawLimit);

  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new HTTPException(400, {
      message: "limit must be an integer between 1 and 100",
    });
  }

  const rows = await listWebhookDeliveries(id, auth.tenant.id, limit);

  return c.json({
    deliveries: rows,
  });
});

  app.post("/v1/webhooks", async (c) => {
    const auth = c.get("auth");
    const input = createWebhookBody.parse(await parseJson(c));
    const secret = mintWebhookSecret();
    const [row] = await db
      .insert(webhooks)
      .values({
        tenantId: auth.tenant.id,
        url: input.url,
        secret,
        events: input.events,
        description: input.description,
        enabled: input.enabled ?? true,
      })
      .returning();
    if (!row) throw new HTTPException(500, { message: "Failed to create webhook" });
    return c.json(
      { webhook: serializeWebhook(row, { includeSecret: true }) },
      201,
    );
  });

  app.delete("/v1/webhooks/:id", async (c) => {
    const auth = c.get("auth");
    const id = c.req.param("id");
    requireUuid(id);
    const deleted = await db
      .delete(webhooks)
      .where(and(eq(webhooks.id, id), eq(webhooks.tenantId, auth.tenant.id)))
      .returning({ id: webhooks.id });
    if (!deleted[0]) throw new HTTPException(404, { message: "Webhook not found" });
    return c.json({ deleted: true, id });
  });

  // ── Sessions (M6 agent browser connect) ──────────────────────────

  app.post("/v1/sessions", async (c) => {
    const auth = c.get("auth");
    const input = createSessionBody.parse(await parseJson(c));

    // Sessions share tenant maxConcurrency budget with running jobs.
    const activeSessions = await countActiveSessions(auth.tenant.id);
    const [runningJobs] = await db
      .select({ n: count() })
      .from(jobs)
      .where(
        and(eq(jobs.tenantId, auth.tenant.id), eq(jobs.status, "running")),
      );
    const used =
      activeSessions + Number(runningJobs?.n ?? 0);
    if (used >= auth.tenant.maxConcurrency) {
      throw new HTTPException(429, {
        message:
          "TENANT_QUOTA: max concurrency reached (sessions + running jobs)",
      });
    }

    try {
      const session = await createAndStartSession({
        tenantId: auth.tenant.id,
        name: input.name,
        browser: input.browser,
        headless: input.headless,
        idleTtlMs: input.idleTtlMs,
        hardTtlMs: input.hardTtlMs,
      });
      return c.json(
        { session: serializeSession(session, { includeConnect: true }) },
        201,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new HTTPException(500, {
        message: `Failed to start browser session: ${message}`,
      });
    }
  });

  app.get("/v1/sessions", async (c) => {
    const auth = c.get("auth");
    const limitRaw = c.req.query("limit");
    const limit = Math.min(
      Math.max(Number.parseInt(limitRaw ?? "20", 10) || 20, 1),
      100,
    );
    const rows = await listSessions(auth.tenant.id, limit);
    return c.json({
      sessions: rows.map((s) =>
        serializeSession(s, { includeConnect: s.status === "ready" }),
      ),
    });
  });

  app.get("/v1/sessions/:id", async (c) => {
    const auth = c.get("auth");
    const id = c.req.param("id");
    requireUuid(id);
    const row = await getSession(auth.tenant.id, id);
    if (!row) throw new HTTPException(404, { message: "Session not found" });
    return c.json({
      session: serializeSession(row, { includeConnect: row.status === "ready" }),
    });
  });

  app.post("/v1/sessions/:id/keepalive", async (c) => {
    const auth = c.get("auth");
    const id = c.req.param("id");
    requireUuid(id);
    const row = await touchSession(auth.tenant.id, id);
    if (!row) {
      throw new HTTPException(404, {
        message: "Session not found or not ready",
      });
    }
    return c.json({
      session: serializeSession(row, { includeConnect: true }),
    });
  });

  app.delete("/v1/sessions/:id", async (c) => {
    const auth = c.get("auth");
    const id = c.req.param("id");
    requireUuid(id);
    const row = await closeSession(auth.tenant.id, id, "client_close");
    if (!row) throw new HTTPException(404, { message: "Session not found" });
    return c.json({ session: serializeSession(row) });
  });

  return app;
}

function assertBootstrapAllowed(
  provided: string | undefined,
  env: ReturnType<typeof loadApiEnv>,
) {
  const required = env.BOOTSTRAP_SECRET;
  if (!required) {
    if (env.NODE_ENV === "production") {
      throw new HTTPException(403, {
        message:
          "Tenant bootstrap disabled: set BOOTSTRAP_SECRET in production",
      });
    }
    // development without secret: open bootstrap (demo / local)
    return;
  }
  if (!provided || provided !== required) {
    throw new HTTPException(403, {
      message: "Invalid or missing X-Bootstrap-Secret",
    });
  }
}
