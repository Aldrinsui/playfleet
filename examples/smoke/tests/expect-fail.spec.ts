import { test, expect } from "@playwright/test";

/** Selected only when worker payload.expectFail is true (--grep @expect-fail). */
test("intentional failure @expect-fail", async ({ page }) => {
  await page.goto("about:blank");
  expect(1, "forced failure for playfleet demo").toBe(2);
});
