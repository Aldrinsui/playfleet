/**
 * Agent login demo — drives a playfleet-hosted browser session.
 *
 * Usage:
 *   export PLAYFLEET_URL=http://127.0.0.1:8080
 *   export PLAYFLEET_API_KEY=pfk_live_…
 *   node examples/agent-login/index.mjs
 *
 * Demo bar: external script connects via Playwright to a remote browser
 * started by POST /v1/sessions.
 */
import { chromium } from "playwright";

const API = process.env.PLAYFLEET_URL || "http://127.0.0.1:8080";
const KEY = process.env.PLAYFLEET_API_KEY;
if (!KEY) {
  console.error("Set PLAYFLEET_API_KEY=pfk_live_…");
  process.exit(1);
}

async function api(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${KEY}`,
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}: ${JSON.stringify(json)}`);
  }
  return json;
}

async function main() {
  console.log("1) Creating session…");
  const { session } = await api("POST", "/v1/sessions", {
    name: "agent-login-demo",
    browser: "chromium",
    headless: true,
    idleTtlMs: 120_000,
    hardTtlMs: 300_000,
  });

  const ws = session.connect?.wsEndpoint;
  if (!ws) throw new Error("No wsEndpoint on session");
  console.log("   session", session.id, "status", session.status);
  console.log("   wsEndpoint", ws);

  console.log("2) Connecting Playwright client…");
  const browser = await chromium.connect(ws);
  const context = await browser.newContext();
  const page = await context.newPage();

  // Keepalive so idle TTL does not reap mid-demo
  const beat = setInterval(() => {
    void api("POST", `/v1/sessions/${session.id}/keepalive`).catch(() => {});
  }, 20_000);

  try {
    console.log("3) Navigating to demo login page…");
    // Public demo form (no real credentials stored)
    await page.goto("https://the-internet.herokuapp.com/login", {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });

    await page.fill("#username", "tomsmith");
    await page.fill("#password", "SuperSecretPassword!");
    await page.click('button[type="submit"]');
    await page.waitForURL("**/secure", { timeout: 15_000 });

    const flash = (await page.locator("#flash").textContent())?.trim() || "";
    const title = await page.title();
    console.log("4) Login result");
    console.log("   title:", title);
    console.log("   flash:", flash.replace(/\s+/g, " "));

    if (!/You logged into a secure area/i.test(flash)) {
      throw new Error("Unexpected login outcome");
    }

    console.log("✓ agent-login demo passed");
  } finally {
    clearInterval(beat);
    await context.close().catch(() => {});
    // Don't browser.close() the remote server if we want session reuse —
    // disconnect leaves the server up; DELETE closes it.
    await browser.close().catch(() => {});
    console.log("5) Closing session…");
    await api("DELETE", `/v1/sessions/${session.id}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
