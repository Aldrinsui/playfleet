import { defineConfig, devices } from "@playwright/test";

/**
 * Tiny fixture project the playfleet worker runs by default.
 * Output/trace dirs come from PLAYFLEET_OUTPUT_DIR when set by the worker.
 */
const outputDir = process.env.PLAYFLEET_OUTPUT_DIR || "test-results";
const traceOn = process.env.PLAYFLEET_TRACE !== "0";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  timeout: 30_000,
  outputDir,
  use: {
    headless: true,
    trace: traceOn ? "on" : "off",
    video: "off",
    screenshot: "off",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
