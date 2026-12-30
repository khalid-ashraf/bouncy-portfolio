import { defineConfig } from "@playwright/test";

const url = "http://localhost:4329";

export default defineConfig({
  testDir: "tests",
  forbidOnly: !!process.env.CI,
  // One at a time, because other tests would distort what the ones with the @speed tag measure.
  // "pnpm test:all" runs the tests without a tag first, then the ones that depend on real time
  // (@timing), both several at once, and then the ones that measure speed (@speed) alone.
  workers: 1,
  retries: 0,
  // "pnpm verify" sets this. Failures and the totals still show in full.
  reporter: process.env.QUIET_TESTS ? "dot" : "list",
  use: { baseURL: url, channel: "chrome" },
  webServer: {
    // Without --ignore-lock, Astro refuses to start while another preview of this project is open.
    command: "pnpm exec astro preview --ignore-lock --port 4329",
    url,
    // Never test a server left over from an older build.
    reuseExistingServer: false,
  },
});
