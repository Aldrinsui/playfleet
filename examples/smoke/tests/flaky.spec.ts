import { test, expect } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Demo flake: fails the first N worker attempts, then passes.
 * Counter is per job id under PLAYFLEET_FLAKE_DIR (set by the worker).
 *
 * Classification: assertion failure → APP_ASSERTION would not retry,
 * so we throw a nav-timeout-shaped error message for the first fails
 * to exercise APP_NAV_TIMEOUT retry path — still a real expect at the end.
 */
test("flaky eventually passes @flaky", async ({ page }) => {
  const dir = process.env.PLAYFLEET_FLAKE_DIR;
  const failsBeforePass = Number(process.env.PLAYFLEET_FLAKE_FAILS ?? "2");
  if (!dir) {
    throw new Error("PLAYFLEET_FLAKE_DIR is required for @flaky suite");
  }
  mkdirSync(dir, { recursive: true });
  const counterPath = join(dir, "count.txt");
  let count = 0;
  if (existsSync(counterPath)) {
    count = Number(readFileSync(counterPath, "utf8")) || 0;
  }
  count += 1;
  writeFileSync(counterPath, String(count), "utf8");

  await page.goto("about:blank");

  if (count <= failsBeforePass) {
    // Shape the error like a navigation timeout so the classifier retries.
    // (Blind APP_ASSERTION is intentionally non-retryable.)
    throw new Error(
      `page.goto: Timeout 30000ms exceeded. navigating to "about:blank" (flake ${count}/${failsBeforePass})`,
    );
  }

  await expect(page.locator("body")).toBeAttached();
});
