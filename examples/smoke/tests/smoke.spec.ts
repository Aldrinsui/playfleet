import { test, expect } from "@playwright/test";

test("opens blank page @smoke", async ({ page }) => {
  await page.goto("about:blank");
  await expect(page.locator("body")).toBeAttached();
});
