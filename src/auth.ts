import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "./db/client.js";
import { apiKeys, tenants, type Tenant } from "./db/schema.js";

const KEY_PREFIX = "pfk_live_";

export type AuthContext = {
  tenant: Tenant;
  apiKeyId: string;
  apiKeyName: string;
};

export function hashApiKey(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/** Generate a one-time plaintext secret + metadata for storage. */
export function mintApiKeySecret(): {
  secret: string;
  keyPrefix: string;
  keyHash: string;
} {
  const raw = randomBytes(24).toString("base64url");
  const secret = `${KEY_PREFIX}${raw}`;
  return {
    secret,
    keyPrefix: secret.slice(0, 16),
    keyHash: hashApiKey(secret),
  };
}

export function extractBearerOrApiKey(headerValue: string | undefined, xApiKey: string | undefined): string | null {
  if (xApiKey?.trim()) return xApiKey.trim();
  if (!headerValue) return null;
  const m = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  return m?.[1]?.trim() || null;
}

export async function authenticateApiKey(
  secret: string,
): Promise<AuthContext | null> {
  if (!secret.startsWith(KEY_PREFIX)) return null;
  const keyHash = hashApiKey(secret);

  const rows = await db
    .select({
      key: apiKeys,
      tenant: tenants,
    })
    .from(apiKeys)
    .innerJoin(tenants, eq(apiKeys.tenantId, tenants.id))
    .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  // Fire-and-forget last used (don't block request on write failure)
  void db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, row.key.id))
    .catch(() => undefined);

  return {
    tenant: row.tenant,
    apiKeyId: row.key.id,
    apiKeyName: row.key.name,
  };
}

export function slugify(input: string): string {
  const s = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return s || `tenant-${randomBytes(3).toString("hex")}`;
}
