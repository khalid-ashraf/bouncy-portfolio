import { defineConfig } from "@playwright/test";

const url = "http://localhost:4329";

export default defineConfig({
  testDir: "tests",
  forbidOnly: !!process.env.CI,
  workers: 1,
  retries: 0,
  reporter: process.env.QUIET_TESTS ? "dot" : "list",
  use: { baseURL: url, channel: "chrome" },
  webServer: {
    // Without --ignore-lock, Astro refuses to start while another preview of this project is open.
    command: "pnpm exec astro preview --ignore-lock --port 4329",
    url,
    reuseExistingServer: false,
  },
});
