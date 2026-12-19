import fs from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const PREINSTALLED_CHROMIUM =
  "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
const fallbackExecutable =
  !process.env.CI && fs.existsSync(PREINSTALLED_CHROMIUM)
    ? PREINSTALLED_CHROMIUM
    : undefined;

// E2E tests run against the static export (out/) served by a plain static
// file server — zero-cost Firebase Hosting serves the same files. Build first
// (`npm run build`) so out/ exists.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    ...(fallbackExecutable
      ? { launchOptions: { executablePath: fallbackExecutable } }
      : {}),
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `python3 -m http.server ${PORT} --directory out`,
    url: `http://localhost:${PORT}/login/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
