import { createHmac, randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "./db/client.js";
import {
  webhookDeliveries,
  webhooks,
  type Job,
  type Webhook,
} from "./db/schema.js";

export function mintWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("base64url")}`;
}

export function signPayload(secret: string, body: string): string {
  const digest = createHmac("sha256", secret).update(body, "utf8").digest("hex");
  return `sha256=${digest}`;
}

export type WebhookEvent = "job.succeeded" | "job.failed" | "job.terminal";

export async function listWebhooks(tenantId: string): Promise<Webhook[]> {
  return db
    .select()
    .from(webhooks)
    .where(eq(webhooks.tenantId, tenantId))
    .orderBy(desc(webhooks.createdAt));
}
export async function listWebhookDeliveries(
  webhookId: string,
  tenantId: string,
  limit = 50,
) {
  return db
    .select({
      event: webhookDeliveries.event,
      success: webhookDeliveries.success,
      statusCode: webhookDeliveries.statusCode,
      createdAt: webhookDeliveries.createdAt,
    })
    .from(webhookDeliveries)
    .innerJoin(webhooks, eq(webhookDeliveries.webhookId, webhooks.id))
    .where(
      and(
        eq(webhooks.id, webhookId),
        eq(webhooks.tenantId, tenantId),
      ),
    )
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(limit);
}

export async function dispatchJobWebhooks(job: Job): Promise<void> {
  if (job.status !== "succeeded" && job.status !== "failed") return;

  const hooks = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.tenantId, job.tenantId), eq(webhooks.enabled, true)));

  if (hooks.length === 0) return;

  const specific: WebhookEvent =
    job.status === "succeeded" ? "job.succeeded" : "job.failed";

  for (const hook of hooks) {
    const subscribed = new Set(hook.events ?? ["job.terminal"]);
    const toSend = new Set<WebhookEvent>();
    if (subscribed.has(specific)) toSend.add(specific);
    if (subscribed.has("job.terminal")) toSend.add("job.terminal");
    for (const event of toSend) {
      await deliver(hook, event, job);
    }
  }
}

async function deliver(hook: Webhook, event: WebhookEvent, job: Job) {
  const payload = {
    id: randomBytes(8).toString("hex"),
    event,
    createdAt: new Date().toISOString(),
    data: {
      job: {
        id: job.id,
        tenantId: job.tenantId,
        name: job.name,
        status: job.status,
        attemptCount: job.attemptCount,
        maxAttempts: job.maxAttempts,
        failureClass: job.failureClass,
        exitCode: job.exitCode,
        errorMessage: job.errorMessage,
        finishedAt: job.finishedAt?.toISOString() ?? null,
      },
    },
  };

  const body = JSON.stringify(payload);
  const signature = signPayload(hook.secret, body);

  let statusCode: number | null = null;
  let success = false;
  let errorMessage: string | null = null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const res = await fetch(hook.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "playfleet-webhooks/1.0",
        "x-playfleet-event": event,
        "x-playfleet-signature": signature,
        "x-playfleet-delivery": payload.id,
      },
      body,
      signal: controller.signal,
    });
    clearTimeout(timer);
    statusCode = res.status;
    success = res.ok;
    if (!res.ok) errorMessage = `HTTP ${res.status}`;
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : String(err);
    success = false;
  }

  await db.insert(webhookDeliveries).values({
    webhookId: hook.id,
    jobId: job.id,
    event,
    statusCode,
    success,
    errorMessage,
  });

  if (!success) {
    console.warn(
      `[webhooks] failed hook=${hook.id} event=${event} job=${job.id}: ${errorMessage}`,
    );
  } else {
    console.log(
      `[webhooks] ok hook=${hook.id} event=${event} job=${job.id} status=${statusCode}`,
    );
  }
}
