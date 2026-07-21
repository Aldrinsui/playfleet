import type { BrowserServer } from "playwright";
import { accessSync } from "node:fs";
import { and, count, desc, eq, inArray, lte, or } from "drizzle-orm";
import { chromium, firefox, webkit } from "playwright";
import { db } from "./db/client.js";
import {
  sessions,
  type Session,
  type SessionStatus,
} from "./db/schema.js";

type LiveHandle = {
  server: BrowserServer;
};

/** In-process live browser servers (API host must have browsers). */
const live = new Map<string, LiveHandle>();

export type CreateSessionInput = {
  tenantId: string;
  name?: string;
  browser?: "chromium" | "firefox" | "webkit";
  headless?: boolean;
  idleTtlMs?: number;
  hardTtlMs?: number;
};

const DEFAULT_IDLE = 300_000;
const DEFAULT_HARD = 1_800_000;

function launcher(browser: "chromium" | "firefox" | "webkit") {
  if (browser === "firefox") return firefox;
  if (browser === "webkit") return webkit;
  return chromium;
}

/** Prefer env override, then common local Chromium paths (OS/install quirks). */
function resolveChromiumExecutable(): string | undefined {
  const fromEnv = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (fromEnv) return fromEnv;

  const home = process.env.HOME || "/root";
  const candidates = [
    `${home}/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome`,
    `${home}/.cache/ms-playwright/chromium-1200/chrome-linux/chrome`,
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/snap/bin/chromium",
  ];
  for (const p of candidates) {
    try {
      accessSync(p);
      return p;
    } catch {
      /* next */
    }
  }
  return undefined;
}

function addMs(from: Date, ms: number): Date {
  return new Date(from.getTime() + ms);
}

export function serializeSession(row: Session, opts?: { includeConnect?: boolean }) {
  const base = {
    id: row.id,
    tenantId: row.tenantId,
    status: row.status,
    browser: row.browser,
    name: row.name,
    headless: row.headless,
    idleTtlMs: row.idleTtlMs,
    hardTtlMs: row.hardTtlMs,
    lastActivityAt: row.lastActivityAt.toISOString(),
    idleExpiresAt: row.idleExpiresAt.toISOString(),
    hardExpiresAt: row.hardExpiresAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    closeReason: row.closeReason,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };

  if (opts?.includeConnect && row.status === "ready" && row.wsEndpoint) {
    return {
      ...base,
      connect: {
        /** Pass to Playwright: chromium.connect(wsEndpoint) */
        wsEndpoint: row.wsEndpoint,
        /** How a client should attach */
        playwright: {
          import: "playwright",
          method: "chromium.connect",
          example: `const browser = await chromium.connect(${JSON.stringify(row.wsEndpoint)});`,
        },
      },
    };
  }

  return base;
}

export async function countActiveSessions(tenantId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(sessions)
    .where(
      and(
        eq(sessions.tenantId, tenantId),
        inArray(sessions.status, ["starting", "ready"]),
      ),
    );
  return Number(row?.n ?? 0);
}

export async function createAndStartSession(
  input: CreateSessionInput,
): Promise<Session> {
  const idleTtlMs = clamp(input.idleTtlMs ?? DEFAULT_IDLE, 30_000, 3_600_000);
  const hardTtlMs = clamp(input.hardTtlMs ?? DEFAULT_HARD, 60_000, 7_200_000);
  const now = new Date();
  const browser = input.browser ?? "chromium";
  const headless = input.headless ?? true;

  const [row] = await db
    .insert(sessions)
    .values({
      tenantId: input.tenantId,
      status: "starting",
      browser,
      name: input.name,
      headless,
      idleTtlMs,
      hardTtlMs,
      lastActivityAt: now,
      idleExpiresAt: addMs(now, idleTtlMs),
      hardExpiresAt: addMs(now, hardTtlMs),
    })
    .returning();

  if (!row) throw new Error("Failed to insert session");

  try {
    const executablePath =
      browser === "chromium" ? resolveChromiumExecutable() : undefined;

    const server = await launcher(browser).launchServer({
      headless,
      executablePath,
      // Bind localhost — connect from same host / SSH tunnel for agents.
      host: process.env.SESSION_BIND_HOST || "127.0.0.1",
      port: 0,
      wsPath: `playfleet/${row.id}`,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });

    const wsEndpoint = server.wsEndpoint();
    live.set(row.id, { server });

    server.on("close", () => {
      live.delete(row.id);
      void markClosedIfLive(row.id, "browser_exited");
    });

    const [ready] = await db
      .update(sessions)
      .set({
        status: "ready",
        wsEndpoint,
        updatedAt: new Date(),
      })
      .where(eq(sessions.id, row.id))
      .returning();

    return ready ?? { ...row, status: "ready" as SessionStatus, wsEndpoint };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const [failed] = await db
      .update(sessions)
      .set({
        status: "error",
        errorMessage: message,
        closedAt: new Date(),
        closeReason: "start_failed",
        updatedAt: new Date(),
      })
      .where(eq(sessions.id, row.id))
      .returning();
    throw Object.assign(new Error(message), { session: failed ?? row });
  }
}

async function markClosedIfLive(id: string, reason: string) {
  await db
    .update(sessions)
    .set({
      status: "closed",
      closedAt: new Date(),
      closeReason: reason,
      wsEndpoint: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(sessions.id, id),
        inArray(sessions.status, ["starting", "ready", "closing"]),
      ),
    );
}

export async function getSession(
  tenantId: string,
  id: string,
): Promise<Session | null> {
  const [row] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, id), eq(sessions.tenantId, tenantId)))
    .limit(1);
  return row ?? null;
}

export async function listSessions(
  tenantId: string,
  limit = 20,
): Promise<Session[]> {
  return db
    .select()
    .from(sessions)
    .where(eq(sessions.tenantId, tenantId))
    .orderBy(desc(sessions.createdAt))
    .limit(limit);
}

export async function touchSession(
  tenantId: string,
  id: string,
): Promise<Session | null> {
  const row = await getSession(tenantId, id);
  if (!row || row.status !== "ready") return null;

  const now = new Date();
  // Don't extend past hard expiry.
  const idleCap = addMs(now, row.idleTtlMs);
  const idleExpiresAt =
    idleCap.getTime() > row.hardExpiresAt.getTime()
      ? row.hardExpiresAt
      : idleCap;

  const [updated] = await db
    .update(sessions)
    .set({
      lastActivityAt: now,
      idleExpiresAt,
      updatedAt: now,
    })
    .where(and(eq(sessions.id, id), eq(sessions.tenantId, tenantId)))
    .returning();

  return updated ?? null;
}

export async function closeSession(
  tenantId: string,
  id: string,
  reason = "client_close",
): Promise<Session | null> {
  const row = await getSession(tenantId, id);
  if (!row) return null;
  if (row.status === "closed" || row.status === "error") return row;

  await db
    .update(sessions)
    .set({ status: "closing", updatedAt: new Date() })
    .where(eq(sessions.id, id));

  const handle = live.get(id);
  if (handle) {
    try {
      await handle.server.close();
    } catch {
      /* ignore */
    }
    live.delete(id);
  }

  const [closed] = await db
    .update(sessions)
    .set({
      status: "closed",
      closedAt: new Date(),
      closeReason: reason,
      wsEndpoint: null,
      updatedAt: new Date(),
    })
    .where(eq(sessions.id, id))
    .returning();

  return closed ?? row;
}

/** Reap idle / hard-expired sessions hosted in this process. */
export async function reapExpiredSessions(): Promise<number> {
  const now = new Date();
  const expired = await db
    .select()
    .from(sessions)
    .where(
      and(
        inArray(sessions.status, ["starting", "ready"]),
        or(
          lte(sessions.idleExpiresAt, now),
          lte(sessions.hardExpiresAt, now),
        ),
      ),
    )
    .limit(50);

  let n = 0;
  for (const s of expired) {
    const reason =
      s.hardExpiresAt.getTime() <= now.getTime() ? "hard_ttl" : "idle_ttl";
    // Only close if we own the live handle OR it's clearly stale starting.
    if (live.has(s.id) || s.status === "starting") {
      await closeSession(s.tenantId, s.id, reason);
      n += 1;
    } else if (!live.has(s.id) && s.status === "ready") {
      // DB says ready but process lost the browser (restart) — mark closed.
      await db
        .update(sessions)
        .set({
          status: "closed",
          closedAt: now,
          closeReason: "orphaned",
          wsEndpoint: null,
          updatedAt: now,
        })
        .where(eq(sessions.id, s.id));
      n += 1;
    }
  }
  return n;
}

export function startSessionReaper(intervalMs = 15_000): () => void {
  const timer = setInterval(() => {
    void reapExpiredSessions().then((n) => {
      if (n > 0) console.log(`[sessions] reaped ${n} expired session(s)`);
    });
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}
